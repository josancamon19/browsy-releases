//! Saved pages are cheap records. Pinning one never keeps a renderer alive.
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, OpenOptions},
    io::Write,
    os::unix::fs::OpenOptionsExt,
    path::Path,
};
use url::Url;

pub type Id = u64;
pub type Result<T> = std::result::Result<T, String>;
pub const ROOT: Id = 0;
pub const FAVORITES: Id = 1;
const MAX_ITEMS: usize = 10_000;
const MAX_URL_BYTES: usize = 16 * 1024;
pub(crate) const MAX_NAME_CHARS: usize = 180;
pub(crate) const MAX_DEPTH: usize = 12;
pub(crate) const MAX_EXPORT_BYTES: usize = 4 * 1024 * 1024;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Item {
    pub id: Id,
    pub parent: Id,
    pub name: String,
    pub url: Option<String>,
    #[serde(default)]
    pub collapsed: bool,
}

impl Item {
    pub(crate) fn is_shortcut(&self) -> bool {
        matches!(
            self.url.as_deref(),
            Some("chrome://history/" | "chrome://newtab/")
        )
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Library {
    next: Id,
    entries: Vec<Item>,
}

pub fn page_url(input: &str) -> Result<String> {
    if input.len() > MAX_URL_BYTES || input.chars().any(char::is_control) {
        return Err("Invalid page address".into());
    }
    let url = Url::parse(input).map_err(|_| "Invalid web address")?;
    // Percent-encoding can push the saved address over the input limit.
    if url.as_str().len() > MAX_URL_BYTES {
        return Err("Invalid page address".into());
    }
    if !matches!(url.scheme(), "http" | "https")
        || !url.has_host()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("Choose an HTTP or HTTPS page without embedded credentials.".into());
    }
    Ok(url.to_string())
}

// These two exact bookmarks map to native controls already on the sidebar.
// Do not pass arbitrary internal names, paths, searches or fragments to Chrome.
pub(crate) fn bookmark_url(input: &str) -> Result<String> {
    match input {
        "chrome://history" | "chrome://history/" => Ok("chrome://history/".into()),
        "chrome://newtab" | "chrome://newtab/" => Ok("chrome://newtab/".into()),
        _ => page_url(input),
    }
}

pub(crate) fn clean_name(name: &str) -> Result<String> {
    let name: String = name
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_NAME_CHARS)
        .collect();
    let name = name.trim();
    if name.is_empty() {
        Err("Enter a name.".into())
    } else {
        Ok(name.to_owned())
    }
}

impl Default for Library {
    fn default() -> Self {
        let mut shelf = Self {
            next: 2,
            entries: vec![],
        };
        for (name, url) in [
            ("Gmail", "https://mail.google.com/"),
            ("Calendar", "https://calendar.google.com/"),
            ("ChatGPT", "https://chatgpt.com/"),
            ("Claude", "https://claude.ai/new"),
        ] {
            shelf.add(FAVORITES, name, Some(url)).unwrap();
        }
        let code = shelf.add(ROOT, "Code", None).unwrap();
        for (name, url) in [
            ("GitHub", "https://github.com/"),
            ("localhost:3000", "http://localhost:3000/"),
            ("localhost:5173", "http://localhost:5173/"),
        ] {
            shelf.add(code, name, Some(url)).unwrap();
        }
        shelf
    }
}

impl Library {
    pub fn load(file: &Path) -> Result<Self> {
        let bytes = match fs::read(file) {
            Ok(data) => data,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(e) => return Err(e.to_string()),
        };
        let value: Self =
            serde_json::from_slice(&bytes).map_err(|_| "Could not read the sidebar file.")?;
        value.validate()?;
        Ok(value)
    }

    /// Write in the same directory so a crash leaves one complete generation.
    pub fn save(&self, file: &Path) -> Result<()> {
        self.validate()?;
        self.write_snapshot(file)
    }

    fn write_snapshot(&self, file: &Path) -> Result<()> {
        let tmp = file.with_extension(format!("{}.tmp", std::process::id()));
        let mut f = OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(&tmp)
            .map_err(|e| e.to_string())?;
        let result = (|| -> std::io::Result<()> {
            f.write_all(&serde_json::to_vec(self)?)?;
            f.sync_all()?;
            fs::rename(&tmp, file)
        })();
        if let Err(e) = result {
            let _ = fs::remove_file(&tmp);
            return Err(e.to_string());
        }
        Ok(())
    }

    fn validate(&self) -> Result<()> {
        self.validate_tree()?;
        for entry in &self.entries {
            if clean_name(&entry.name)? != entry.name {
                return Err("Invalid sidebar item".into());
            }
            if entry.is_shortcut() {
                continue;
            }
            if let Some(url) = &entry.url {
                page_url(url)?;
            }
        }
        Ok(())
    }

    fn validate_tree(&self) -> Result<()> {
        let by_id: HashMap<_, _> = self.entries.iter().map(|item| (item.id, item)).collect();
        if self.next < 2 || self.entries.len() > MAX_ITEMS || by_id.len() != self.entries.len() {
            return Err("Invalid sidebar data".into());
        }
        for entry in &self.entries {
            if entry.id < 2 || entry.id >= self.next {
                return Err("Invalid sidebar item".into());
            }
            if entry.parent == FAVORITES && entry.url.is_none() {
                return Err("Only pages can be favorites.".into());
            }
            let mut parent = entry.parent;
            let mut depth = 0;
            while parent > FAVORITES {
                depth += 1;
                if depth > MAX_DEPTH || parent == entry.id {
                    return Err("A folder cannot contain itself or be nested that deeply.".into());
                }
                let folder = by_id
                    .get(&parent)
                    .filter(|item| item.url.is_none())
                    .ok_or("Folder not found")?;
                parent = folder.parent;
            }
        }
        Ok(())
    }

    pub(crate) fn entries(&self) -> &[Item] {
        &self.entries
    }

    pub fn get(&self, id: Id) -> Result<&Item> {
        self.entries
            .iter()
            .find(|i| i.id == id)
            .ok_or("Item not found".into())
    }

    pub fn children(&self, parent: Id) -> impl Iterator<Item = &Item> {
        self.entries.iter().filter(move |i| i.parent == parent)
    }

    fn folders(&self, parent: Id) -> impl Iterator<Item = &Item> {
        self.children(parent).filter(|i| i.url.is_none())
    }

    // Check only newly introduced sibling names. Older libraries can contain
    // duplicates and must remain readable and editable.
    fn check_folder_name(&self, parent: Id, name: &str) -> Result<()> {
        if self.folders(parent).any(|folder| folder.name == name) {
            return Err("A folder with this name already exists here.".into());
        }
        Ok(())
    }

    /// Flatten once per change. Keeping children in insertion order also makes
    /// the serialized format easy to inspect and recover by hand.
    pub fn ordered(&self) -> Vec<(&Item, usize)> {
        let mut groups: HashMap<Id, Vec<&Item>> = HashMap::new();
        for item in &self.entries {
            groups.entry(item.parent).or_default().push(item);
        }
        let mut stack: Vec<_> = groups
            .remove(&ROOT)
            .unwrap_or_default()
            .into_iter()
            .rev()
            .map(|item| (item, 0))
            .collect();
        let mut list = Vec::with_capacity(self.entries.len());
        while let Some((item, depth)) = stack.pop() {
            if let Some(children) = groups.remove(&item.id) {
                stack.extend(children.into_iter().rev().map(|child| (child, depth + 1)));
            }
            list.push((item, depth));
        }
        list
    }

    pub fn add(&mut self, parent: Id, name: &str, url: Option<&str>) -> Result<Id> {
        let url = url.map(page_url).transpose()?;
        let name = clean_name(name)?;
        if parent == FAVORITES && url.is_none() {
            return Err("Only pages can be favorites.".into());
        }
        if parent > FAVORITES && self.get(parent)?.url.is_some() {
            return Err("Choose a folder.".into());
        }
        if url.is_none() {
            self.check_folder_name(parent, &name)?;
        } else if let Some(duplicate) = self.children(parent).find(|i| i.url == url) {
            return Ok(duplicate.id);
        }
        self.push(parent, name, url, false)
    }

    fn push(
        &mut self,
        parent: Id,
        name: String,
        url: Option<String>,
        collapsed: bool,
    ) -> Result<Id> {
        if self.entries.len() >= MAX_ITEMS {
            return Err("The sidebar is full.".into());
        }
        let id = self.next;
        self.next = self.next.checked_add(1).ok_or("Invalid ID")?;
        self.entries.push(Item {
            id,
            parent,
            name,
            url,
            collapsed,
        });
        Ok(id)
    }

    pub fn rename(&mut self, id: Id, name: &str) -> Result<()> {
        let index = self
            .entries
            .iter()
            .position(|i| i.id == id)
            .ok_or("Item not found")?;
        let name = clean_name(name)?;
        let item = &self.entries[index];
        if item.url.is_none() && item.name != name {
            self.check_folder_name(item.parent, &name)?;
        }
        self.entries[index].name = name;
        Ok(())
    }

    pub fn toggle(&mut self, id: Id) -> Result<()> {
        let folder = self
            .entries
            .iter_mut()
            .find(|i| i.id == id && i.url.is_none())
            .ok_or("Folder not found")?;
        folder.collapsed = !folder.collapsed;
        Ok(())
    }

    // A disclosure click changes one bit in an already validated tree. Keep
    // the atomic write but avoid cloning the tree and parsing every URL again.
    pub(crate) fn toggle_and_save(&mut self, id: Id, file: &Path) -> Result<()> {
        self.toggle(id)?;
        if let Err(error) = self.write_snapshot(file) {
            self.toggle(id)?;
            return Err(error);
        }
        Ok(())
    }

    // Reveal a folder without expanding any of its descendants. A drag
    // between import and reveal may have put it inside a closed folder.
    pub(crate) fn reveal_and_save(&mut self, mut id: Id, file: &Path) -> Result<bool> {
        let mut closed = Vec::new();
        loop {
            let (index, folder) = self
                .entries
                .iter()
                .enumerate()
                .find(|(_, item)| item.id == id && item.url.is_none())
                .ok_or("The imported folder is no longer in the sidebar.")?;
            if folder.collapsed {
                closed.push(index);
            }
            if folder.parent == ROOT {
                break;
            }
            id = folder.parent;
        }
        if closed.is_empty() {
            return Ok(false);
        }
        for &index in &closed {
            self.entries[index].collapsed = false;
        }
        if let Err(error) = self.write_snapshot(file) {
            for index in closed {
                self.entries[index].collapsed = true;
            }
            return Err(error);
        }
        Ok(true)
    }

    pub fn relocate(&mut self, id: Id, parent: Id, before: Option<Id>) -> Result<()> {
        self.relocate_with(id, parent, before, |_| Ok(()))
    }

    pub(crate) fn relocate_and_save(
        &mut self,
        id: Id,
        parent: Id,
        before: Option<Id>,
        file: &Path,
    ) -> Result<()> {
        self.relocate_with(id, parent, before, |lib| lib.write_snapshot(file))
    }

    // Existing names and URLs are unchanged. Check the hierarchy when
    // reparenting (including the depth of descendants), then commit once.
    // Both a rejected move and a failed save restore the exact input order.
    fn relocate_with(
        &mut self,
        id: Id,
        parent: Id,
        before: Option<Id>,
        commit: impl FnOnce(&Self) -> Result<()>,
    ) -> Result<()> {
        if before == Some(id) {
            return Ok(());
        }
        let from = self
            .entries
            .iter()
            .position(|i| i.id == id)
            .ok_or("Item not found")?;
        let target = if let Some(neighbor) = before {
            self.entries
                .iter()
                .position(|i| i.id == neighbor && i.parent == parent)
                .ok_or("Move destination no longer exists")?
        } else {
            self.entries.len()
        };
        // Compute the insertion point in the list after removal.
        let to = target - usize::from(from < target);
        let old_parent = self.entries[from].parent;
        if from == to && parent == old_parent {
            return Ok(());
        }
        if parent != old_parent && self.entries[from].url.is_none() {
            self.check_folder_name(parent, &self.entries[from].name)?;
        }
        let mut moved = self.entries.remove(from);
        moved.parent = parent;
        self.entries.insert(to, moved);
        let checked = if parent == old_parent {
            Ok(())
        } else {
            self.validate_tree()
        };
        if let Err(error) = checked.and_then(|()| commit(self)) {
            let mut original = self.entries.remove(to);
            original.parent = old_parent;
            self.entries.insert(from, original);
            return Err(error);
        }
        Ok(())
    }

    // The flat file only orders siblings. Children may have been saved or
    // moved long after their folder. Lift them into its slot, in their own
    // order, without copying URLs or disturbing open tab associations.
    pub fn remove(&mut self, id: Id) -> Result<()> {
        let item = self.get(id)?;
        if item.url.is_some() {
            self.entries.retain(|i| i.id != id);
            return Ok(());
        }
        let parent = item.parent;
        // The dissolved folder frees its name. Check all incoming folders
        // against surviving siblings and one another before changing the tree.
        let mut names: HashSet<_> = self
            .folders(parent)
            .filter(|folder| folder.id != id)
            .map(|folder| folder.name.as_str())
            .collect();
        for child in self.folders(id) {
            if !names.insert(child.name.as_str()) {
                return Err(format!(
                    "Rename one of the “{}” folders before dissolving “{}”.",
                    child.name, item.name
                ));
            }
        }
        let (mut children, mut others): (Vec<_>, Vec<_>) =
            self.entries.drain(..).partition(|i| i.parent == id);
        for child in &mut children {
            child.parent = parent;
        }
        let at = others
            .iter()
            .position(|i| i.id == id)
            .ok_or("Folder not found")?;
        others.splice(at..=at, children);
        self.entries = others;
        Ok(())
    }

    pub fn ids(&self) -> HashSet<Id> {
        self.entries.iter().map(|item| item.id).collect()
    }
}

#[derive(Default, Serialize, Debug, PartialEq)]
pub(crate) struct ImportSummary {
    pub pages: usize,
    pub folders: usize,
    pub skipped: usize,
}

/// Index an export once so a large folder never rescans the library per link.
pub(crate) struct ImportIndex<'a> {
    library: &'a mut Library,
    folders: HashMap<(Id, String), Id>,
    pages: HashSet<(Id, String)>,
    pub summary: ImportSummary,
}

impl<'a> ImportIndex<'a> {
    pub fn new(library: &'a mut Library) -> Self {
        let mut folders = HashMap::new();
        let mut pages = HashSet::new();
        for entry in &library.entries {
            if let Some(url) = &entry.url {
                pages.insert((entry.parent, url.clone()));
            } else {
                folders
                    .entry((entry.parent, entry.name.clone()))
                    .or_insert(entry.id);
            }
        }
        Self {
            library,
            folders,
            pages,
            summary: ImportSummary::default(),
        }
    }

    // Materialize a folder path only when it contains a valid web page.
    // Reserve one level for the source folder and flatten any excess depth.
    pub fn link<'b>(
        &mut self,
        root: Id,
        parents: impl Iterator<Item = &'b str>,
        label: &str,
        address: &str,
    ) -> Result<()> {
        self.record(root, parents, label, page_url(address))
    }

    pub(crate) fn record<'b>(
        &mut self,
        root: Id,
        parents: impl Iterator<Item = &'b str>,
        label: &str,
        address: Result<String>,
    ) -> Result<()> {
        let Ok(url) = address else {
            self.summary.skipped += 1;
            return Ok(());
        };
        let mut parent = root;
        for name in parents.filter(|s| !s.is_empty()).take(MAX_DEPTH - 1) {
            let (id, new) = self.folder(parent, name)?;
            self.summary.folders += usize::from(new);
            parent = id;
        }
        if self.page(parent, label, url)? {
            self.summary.pages += 1;
        } else {
            self.summary.skipped += 1;
        }
        Ok(())
    }

    pub fn folder(&mut self, parent: Id, name: &str) -> Result<(Id, bool)> {
        let name = clean_name(name)?;
        let key = (parent, name.clone());
        if let Some(&id) = self.folders.get(&key) {
            return Ok((id, false));
        }
        let id = self.library.push(parent, name, None, true)?;
        self.folders.insert(key, id);
        Ok((id, true))
    }

    pub fn page(&mut self, parent: Id, name: &str, url: String) -> Result<bool> {
        if !self.pages.insert((parent, url.clone())) {
            return Ok(false);
        }
        let name = clean_name(name).or_else(|_| clean_name(&url))?;
        // The caller passes a validated page or shortcut. Save checks the full tree.
        self.library.push(parent, name, Some(url), false)?;
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn moves_protect_tree_and_preserve_order() {
        let mut s = Library::default();
        let a = s.add(ROOT, "Work", None).unwrap();
        let b = s.add(a, "Team", None).unwrap();
        let first = s.add(b, "A", Some("https://example.com/a")).unwrap();
        let second = s.add(b, "B", Some("https://example.com/b")).unwrap();
        let old = s.clone();
        assert!(s.relocate(a, b, None).is_err());
        assert!(s.relocate(a, FAVORITES, None).is_err());
        assert!(s.relocate(b, first, None).is_err());
        assert_eq!(s, old);
        s.relocate(second, b, Some(first)).unwrap();
        assert_eq!(s.children(b).next().unwrap().id, second);
        s.remove(b).unwrap();
        assert_eq!(s.children(a).count(), 2);
        assert_eq!(s.ordered().last().unwrap().1, 1);
    }

    #[test]
    fn reparenting_checks_the_deepest_child_before_committing() {
        let mut shelf = Library::default();
        let mut parent = ROOT;
        for _ in 0..MAX_DEPTH {
            parent = shelf.add(parent, "Nested", None).unwrap();
        }
        let folder = shelf.add(ROOT, "Project", None).unwrap();
        let link = shelf
            .add(folder, "App", Some("https://example.test/"))
            .unwrap();
        let before = shelf.clone();
        assert!(shelf.relocate(folder, parent, None).is_err());
        assert_eq!(shelf, before);
        shelf.relocate(link, parent, None).unwrap();
        assert_eq!(shelf.get(link).unwrap().parent, parent);
        shelf.validate().unwrap();
    }

    #[test]
    fn moving_forward_backward_and_to_the_end_preserves_the_other_siblings() {
        let mut shelf = Library::default();
        let group = shelf.add(ROOT, "Projects", None).unwrap();
        let ids: Vec<_> = (0..6)
            .map(|i| shelf.add(group, &i.to_string(), None).unwrap())
            .collect();
        for &id in &ids {
            for before in ids.iter().copied().map(Some).chain([None]) {
                let mut changed = shelf.clone();
                changed.relocate(id, group, before).unwrap();
                let mut expected = ids.clone();
                if before != Some(id) {
                    expected.retain(|&other| other != id);
                    let slot = expected
                        .iter()
                        .position(|&other| Some(other) == before)
                        .unwrap_or(expected.len());
                    expected.insert(slot, id);
                }
                assert_eq!(
                    changed.children(group).map(|i| i.id).collect::<Vec<_>>(),
                    expected
                );
            }
        }
    }

    #[test]
    fn dissolving_a_reordered_folder_lifts_the_children_in_place() {
        let mut shelf = Library::default();
        let root = shelf.add(ROOT, "Projects", None).unwrap();
        let folder = shelf.add(root, "Group", None).unwrap();
        let left = shelf.add(root, "Left", None).unwrap();
        let nested = shelf.add(folder, "Nested", None).unwrap();
        let page = shelf
            .add(folder, "App", Some("https://example.test/"))
            .unwrap();
        let inside = shelf
            .add(nested, "Notes", Some("https://notes.test/"))
            .unwrap();
        let right = shelf.add(root, "Right", None).unwrap();
        shelf.relocate(folder, root, Some(right)).unwrap();
        shelf.relocate(page, folder, Some(nested)).unwrap();
        // Adding another sibling inside the folder puts this entry after the
        // right-hand neighbor in storage. Display order still takes priority.
        let final_page = shelf
            .add(folder, "Last", Some("https://end.test/"))
            .unwrap();
        shelf.remove(folder).unwrap();
        assert_eq!(
            shelf.children(root).map(|row| row.id).collect::<Vec<_>>(),
            [left, page, nested, final_page, right]
        );
        assert_eq!(shelf.get(inside).unwrap().parent, nested);
        shelf.validate().unwrap();
    }

    #[test]
    fn rejects_invalid_links_and_names() {
        for dangerous in [
            "javascript:alert(1)",
            "data:text/plain,not-a-site",
            "file:///tmp/page",
            "https://user:pass@example.com",
            "https://exam\nple.com",
        ] {
            assert!(page_url(dangerous).is_err());
        }
        assert_eq!(
            page_url("http://localhost:3000").unwrap(),
            "http://localhost:3000/"
        );
        assert!(Library::default().add(ROOT, "  ", None).is_err());
    }

    #[test]
    fn writes_only_saved_items_and_fails_closed_on_damage() {
        let shelf = Library::default();
        let file = std::env::temp_dir().join(format!("browsy-library-{}.json", std::process::id()));
        shelf.save(&file).unwrap();
        assert_eq!(Library::load(&file).unwrap(), shelf);
        fs::write(&file, b"not json").unwrap();
        assert!(Library::load(&file).is_err());
        assert_eq!(fs::read(&file).unwrap(), b"not json");
        fs::remove_file(file).unwrap();
    }
}
