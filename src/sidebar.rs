//! Translate a Chromium window snapshot into one sidebar per window.
//! Nothing from the live tab list is written to the saved library implicitly.
use crate::library::{FAVORITES, Id, ImportSummary, Item, Library, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
};
use url::Url;

fn https_host(url: &Url) -> Option<&str> {
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    url.host_str()
}

// Signed-out Google apps leave their original origin. Only associate a known
// Google landing page or an explicit service + matching HTTPS return address
// with a pin. A generic Google account page must stay an ordinary tab.
fn app_home(url: &Url) -> Option<&'static str> {
    const MAIL: &str = "https://mail.google.com/";
    const CALENDAR: &str = "https://calendar.google.com/";
    match https_host(url)? {
        "mail.google.com" => Some(MAIL),
        "calendar.google.com" => Some(CALENDAR),
        "chatgpt.com" => Some("https://chatgpt.com/"),
        "claude.ai" => Some("https://claude.ai/new"),
        "workspace.google.com" => match url.path().trim_end_matches('/') {
            "/products/gmail" => Some(MAIL),
            "/products/calendar" => Some(CALENDAR),
            _ => None,
        },
        "accounts.google.com"
            if url.path().starts_with("/v3/signin/")
                || url.path().starts_with("/signin/")
                || url.path() == "/ServiceLogin" =>
        {
            let mut service = None;
            let mut destination = None;
            for (key, value) in url.query_pairs() {
                match key.as_ref() {
                    "service" if service.is_none() => service = Some(value),
                    "continue" if destination.is_none() => {
                        destination = Some(Url::parse(&value).ok()?)
                    }
                    "service" | "continue" => return None,
                    _ => {}
                }
            }
            match (service?.as_ref(), https_host(&destination?)?) {
                ("mail", "mail.google.com") => Some(MAIL),
                ("cl", "calendar.google.com") => Some(CALENDAR),
                _ => None,
            }
        }
        _ => None,
    }
}

#[derive(Debug, Deserialize, Default)]
pub struct Tab {
    pub tab: Id,
    pub name: String,
    pub url: String,
    pub active: bool,
    #[serde(default)]
    pub loading: bool,
}

#[derive(Debug, Serialize)]
struct Row<'a> {
    id: Id,
    parent: Id,
    tab: Id,
    depth: usize,
    name: &'a str,
    url: &'a str,
    active: bool,
    loading: bool,
    folder: bool,
    collapsed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    next: Option<Id>,
}

impl<'a> Row<'a> {
    fn saved(item: &'a Item, depth: usize, live: Option<&'a Tab>) -> Self {
        Self {
            id: item.id,
            parent: item.parent,
            tab: live.map_or(0, |t| t.tab),
            depth,
            name: &item.name,
            url: item.url.as_deref().unwrap_or_default(),
            active: live.is_some_and(|t| t.active),
            loading: live.is_some_and(|t| t.loading),
            folder: item.url.is_none(),
            collapsed: item.collapsed,
            next: None,
        }
    }
    fn open(t: &'a Tab) -> Self {
        let name = if t.url.starts_with("chrome://newtab")
            || t.url.starts_with("brave://newtab")
            || (t.url.starts_with("chrome-extension://")
                && t.url.ends_with("/newtab.html")
                && t.url.contains(crate::launch::EXTENSION_ID))
        {
            "Start Page"
        } else if !t.name.trim().is_empty() {
            &t.name
        } else if !t.url.is_empty() {
            &t.url
        } else {
            "New Tab"
        };
        Self {
            id: 0,
            parent: 0,
            tab: t.tab,
            depth: 0,
            name,
            url: &t.url,
            active: t.active,
            loading: t.loading,
            folder: false,
            collapsed: false,
            next: None,
        }
    }
}

struct Slot {
    entry: usize,
    depth: usize,
    next: Option<Id>,
}

struct Location {
    entry: usize,
    // Hidden links point to the collapsed folder that represents them.
    // Favorites have their own grid, outside the scrolling list.
    saved: Option<usize>,
}

// One index shared by all windows until the next successful library edit.
// Store offsets to avoid copying the names and URLs of imported pages.
#[derive(Default)]
struct Outline {
    favorites: Vec<usize>,
    // Include collapsed descendants in menu order without materializing rows.
    folders: Vec<(usize, usize)>,
    saved: Vec<Slot>,
    locations: HashMap<Id, Location>,
    by_url: Vec<usize>,
}

impl Outline {
    fn new(lib: &Library) -> Self {
        let mut outline = Self::default();
        let entries = lib.entries();
        for (entry, item) in entries.iter().enumerate() {
            outline
                .locations
                .insert(item.id, Location { entry, saved: None });
            if item.parent == FAVORITES {
                outline.favorites.push(entry);
                if !item.is_shortcut() {
                    outline.by_url.push(entry);
                }
            }
        }
        let mut collapsed = None;
        let mut last_child = HashMap::new();
        for (item, depth) in lib.ordered() {
            let location = outline.locations.get_mut(&item.id).unwrap();
            let entry = location.entry;
            if item.url.is_none() {
                outline.folders.push((entry, depth));
            } else if !item.is_shortcut() {
                outline.by_url.push(entry);
            }
            if let Some((level, folder)) = collapsed {
                if depth > level {
                    location.saved = Some(folder);
                    continue;
                }
                collapsed = None;
            }
            let index = outline.saved.len();
            location.saved = Some(index);
            if let Some(previous) = last_child.insert(item.parent, index) {
                outline.saved[previous].next = Some(item.id);
            }
            outline.saved.push(Slot {
                entry,
                depth,
                next: None,
            });
            if item.collapsed && item.url.is_none() {
                collapsed = Some((depth, index));
            }
        }
        // Stable order gives favorites priority, then links in display order.
        outline.by_url.sort_by_key(|&i| entries[i].url.as_deref());
        outline
    }

    fn matching<'a>(&'a self, entries: &'a [Item], url: &'a str) -> impl Iterator<Item = Id> + 'a {
        let start = self
            .by_url
            .partition_point(|&i| entries[i].url.as_deref() < Some(url));
        self.by_url[start..]
            .iter()
            .map(|&i| &entries[i])
            .take_while(move |item| item.url.as_deref() == Some(url))
            .map(|item| item.id)
    }
}

#[derive(Default)]
struct Window {
    // Saved link -> live tab, retained as a page navigates within a site.
    bound: HashMap<Id, Id>,
    revision: u64,
    // Only open pages and active folder indicators need remembered state.
    activity: HashMap<usize, (Id, bool, bool)>,
}

impl Window {
    fn bind(&mut self, id: Id, tab: Id) {
        self.bound.retain(|_, value| *value != tab);
        self.bound.insert(id, tab);
    }

    fn rows<'a>(
        &self,
        entries: &'a [Item],
        outline: &Outline,
        start: usize,
        count: usize,
    ) -> Vec<Row<'a>> {
        let end = start.saturating_add(count).min(outline.saved.len());
        (start..end)
            .map(|index| {
                let slot = &outline.saved[index];
                let mut row = Row::saved(&entries[slot.entry], slot.depth, None);
                row.next = slot.next;
                if let Some(&state) = self.activity.get(&index) {
                    (row.tab, row.active, row.loading) = state;
                }
                row
            })
            .collect()
    }

    fn render(&mut self, entries: &[Item], outline: &Outline, tabs: &[Tab], stamp: u64) -> Value {
        let previous = std::mem::take(&mut self.activity);
        let (favorites, open, stable_bindings) = self.refresh(entries, outline, tabs, true);
        // An ordinary tab switch can reuse the native viewport, even when
        // the selected tab or a page title changed.
        if self.revision == 0 || previous != self.activity {
            self.revision = stamp;
        }
        let selected = self
            .activity
            .iter()
            .find_map(|(&index, &(_, active, _))| active.then_some(index));
        let mut active = tabs.iter().filter(|t| t.active);
        let selection = active.next().map_or(0, |t| t.tab);
        // With the same snapshot and bindings, switching between two open
        // rows or favorites cannot change a saved row or its revision.
        // The caller must also find the new selection in those two lists.
        let stable_selection =
            stable_bindings && selected.is_none() && selection != 0 && active.next().is_none();
        let selected_item = self
            .bound
            .iter()
            .find_map(|(&id, &tab)| (tab == selection).then_some(id));
        json!({
            "favorites":favorites,
            "tabs":open,
            "saved_count":outline.saved.len(),
            "selected_saved":selected,
            "revision":self.revision,
            "selection":selection,
            "selected_item":selected_item,
            "stable_selection":stable_selection,
        })
    }

    // A hidden window still needs sticky, per-window tab bindings. The
    // saved rows and revision belong to the last rendered viewport.
    fn shortcuts(&mut self, entries: &[Item], outline: &Outline, tabs: &[Tab]) -> Value {
        let (favorites, open, _) = self.refresh(entries, outline, tabs, false);
        // Only send data used by number keys. The app can resume an
        // unclaimed local project by URL without drawing any buttons.
        let pins: Vec<_> = favorites
            .iter()
            .take(9)
            .map(|r| json!({"id":r.id, "tab":r.tab, "url":r.url}))
            .collect();
        let pages: Vec<_> = open
            .iter()
            .map(|r| json!({"tab":r.tab, "url":r.url}))
            .collect();
        json!({"favorites":pins,"tabs":pages})
    }

    fn refresh<'a>(
        &mut self,
        entries: &'a [Item],
        outline: &Outline,
        tabs: &'a [Tab],
        update_rows: bool,
    ) -> (Vec<Row<'a>>, Vec<Row<'a>>, bool) {
        let live: HashMap<_, _> = tabs.iter().map(|tab| (tab.tab, tab)).collect();
        let mut stable_bindings = update_rows && live.len() == tabs.len() && !live.contains_key(&0);
        // Never leave an unrelated site under a trusted favorite's name. A
        // just-created tab can report an empty URL while the navigation starts.
        self.bound.retain(|saved, id| {
            let Some(tab) = live.get(id) else {
                return false;
            };
            if tab.url.is_empty() || (tab.loading && tab.url == "about:blank") {
                return true;
            }
            let Some(original) = entries[outline.locations[saved].entry].url.as_deref() else {
                return false;
            };
            if tab.url == original {
                return true;
            }
            // A different saved address wins over same-site continuity.
            // The matching pass below leaves a second copy visible if its
            // destination is already occupied by another tab.
            if outline.matching(entries, &tab.url).next().is_some() {
                return false;
            }
            match (Url::parse(original), Url::parse(&tab.url)) {
                (Ok(a), Ok(b)) => {
                    (a.scheme() == b.scheme() && a.origin() == b.origin())
                        || app_home(&b) == Some(original)
                }
                _ => false,
            }
        });
        let mut claimed: HashSet<_> = self.bound.values().copied().collect();
        // Reconnect restored pages by exact URL first. Each open tab can
        // bind to just one link, even across folders with the same URL.
        for t in tabs {
            if claimed.contains(&t.tab) {
                continue;
            }
            if let Some(id) = outline
                .matching(entries, &t.url)
                .find(|id| !self.bound.contains_key(id))
            {
                self.bound.insert(id, t.tab);
                claimed.insert(t.tab);
            }
        }
        if update_rows {
            for (id, tab) in &self.bound {
                let Some(index) = outline.locations[id].saved else {
                    continue;
                };
                let page = live[tab];
                if entries[outline.saved[index].entry].id == *id {
                    self.activity
                        .insert(index, (*tab, page.active, page.loading));
                } else if page.active {
                    self.activity.insert(index, (0, true, false));
                }
            }
        }
        let mut favorites: Vec<_> = outline
            .favorites
            .iter()
            .map(|&i| {
                let item = &entries[i];
                Row::saved(
                    item,
                    0,
                    self.bound
                        .get(&item.id)
                        .and_then(|id| live.get(id))
                        .copied(),
                )
            })
            .collect();
        // Restoring an inbox, week or thread gives Chromium a different URL
        // from the app's home page. Match only after all exact saved links
        // have had first choice. Other tabs on the same site remain visible.
        let mut vacant = favorites.iter().filter(|row| row.tab == 0).count();
        // Moving a saved link to Favorites can give one app several pins.
        // Keep a cursor per app so each scans the grid once in display order,
        // even when several restored tabs share that home address.
        let mut cursors = HashMap::new();
        for tab in tabs
            .iter()
            .filter(|t| t.active)
            .chain(tabs.iter().filter(|t| !t.active))
        {
            if vacant == 0 {
                break;
            }
            if claimed.contains(&tab.tab) || !tab.url.starts_with("https://") {
                continue;
            }
            let Some(home) = Url::parse(&tab.url).ok().and_then(|url| app_home(&url)) else {
                continue;
            };
            let pins = cursors.entry(home).or_insert(0..favorites.len());
            if let Some(i) = pins.find(|&i| favorites[i].tab == 0 && favorites[i].url == home) {
                // An occupied exact link can leave a second copy for a home
                // pin. The next retain pass drops that binding, so a new
                // active tab could win the pin even with unchanged URLs.
                if stable_bindings && outline.matching(entries, &tab.url).next().is_some() {
                    stable_bindings = false;
                }
                let row = &mut favorites[i];
                row.tab = tab.tab;
                row.active = tab.active;
                row.loading = tab.loading;
                self.bound.insert(row.id, tab.tab);
                claimed.insert(tab.tab);
                vacant -= 1;
            }
        }
        // The engine owns live order, including keyboard moves and restore.
        let open = tabs
            .iter()
            .filter(|t| !claimed.contains(&t.tab))
            .map(Row::open)
            .collect();
        (favorites, open, stable_bindings)
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Command {
    ImportArc {
        markdown: String,
        preview: bool,
    },
    ImportArcBookmarks {
        html: String,
        preview: bool,
    },
    ImportArcSidebar {
        json: String,
        #[serde(default)]
        bookmarks: Vec<(String, String)>,
        preview: bool,
    },
    ImportChrome {
        profile: Option<String>,
        html: String,
        preview: bool,
    },
    ImportChromeBookmarks {
        profile: Option<String>,
        json: String,
        account: Option<String>,
        preview: bool,
    },
    View {
        window: Id,
        tabs: Vec<Tab>,
        // Existing clients send the previous revision. Only requests for
        // saved rows and folder destinations need to match a snapshot.
        #[serde(default)]
        revision: u64,
    },
    Shortcuts {
        window: Id,
        tabs: Vec<Tab>,
    },
    Rows {
        window: Id,
        revision: u64,
        start: usize,
        count: usize,
    },
    Folders {
        window: Id,
        revision: u64,
    },
    Forget {
        window: Id,
    },
    IsSaved {
        url: String,
    },
    BoundTab {
        window: Id,
        id: Id,
    },
    Bind {
        window: Id,
        id: Id,
        tab: Id,
    },
    Add {
        parent: Id,
        before: Option<Id>,
        #[serde(default)]
        append: bool,
        name: String,
        url: Option<String>,
        window: Option<Id>,
        tab: Option<Id>,
    },
    Toggle {
        id: Id,
    },
    Reveal {
        id: Id,
    },
    Rename {
        id: Id,
        name: String,
    },
    Remove {
        id: Id,
    },
    Move {
        id: Id,
        parent: Id,
        before: Option<Id>,
    },
}

impl Command {
    fn merge_import(self, target: &mut Library) -> Result<(ImportSummary, bool)> {
        match self {
            Self::ImportArc { markdown, preview } => {
                Ok((crate::arc::merge(target, &markdown)?, preview))
            }
            Self::ImportArcBookmarks { html, preview } => {
                Ok((crate::chrome::merge_arc_bookmarks(target, &html)?, preview))
            }
            Self::ImportChrome {
                html,
                profile,
                preview,
            } => Ok((
                crate::chrome::merge(target, &html, profile.as_deref())?,
                preview,
            )),
            Self::ImportChromeBookmarks {
                profile,
                json,
                account,
                preview,
            } => Ok((
                crate::chrome::merge_bookmarks(
                    target,
                    &json,
                    account.as_deref(),
                    profile.as_deref(),
                )?,
                preview,
            )),
            Self::ImportArcSidebar {
                json,
                bookmarks,
                preview,
            } => Ok((
                crate::arc_sidebar::merge(target, &json, &bookmarks)?,
                preview,
            )),
            _ => Err("Choose a browser to import from.".into()),
        }
    }
}

// An import can parse tens of megabytes. The worker gets a private tree,
// never the path, the live window bindings or a pointer to the sidebar.
pub(crate) enum ImportDraft {
    New(u64, Library),
    Reviewed(u64, Library),
    Closed,
}

impl ImportDraft {
    pub(crate) fn review(&mut self, command: Command) -> Result<Value> {
        let Self::New(revision, mut tree) = std::mem::replace(self, Self::Closed) else {
            return Err("Start a new review.".into());
        };
        let before = tree.entries().len();
        let arc_bookmarks = matches!(command, Command::ImportArcBookmarks { .. });
        let (summary, preview) = command.merge_import(&mut tree)?;
        if !preview {
            return Err("Review your selection before importing.".into());
        }
        // Only return a few display names. The source files, including all
        // unrelated browser metadata, can be released before showing the UI.
        let mut result = json!(summary);
        let pages = tree.entries()[before..]
            .iter()
            .filter(|item| item.url.is_some());
        let mut root = pages.clone().next().ok_or("No new pages to import.")?;
        let examples: Vec<_> = pages.take(3).map(|item| item.name.as_str()).collect();
        result["examples"] = json!(examples);
        // Follow a new page back to its destination, even on a repeat import.
        // A standalone Arc bookmarks export reveals the group inside From Arc.
        let mut child = root;
        while root.parent != crate::library::ROOT {
            child = root;
            root = tree.get(root.parent)?;
        }
        if arc_bookmarks {
            result["destination"] = json!(format!("{} › {}", root.name, child.name));
            result["folder"] = json!(child.id);
        } else {
            result["destination"] = json!(root.name);
            result["folder"] = json!(root.id);
        }
        *self = Self::Reviewed(revision, tree);
        Ok(result)
    }
}

pub struct Sidebar {
    path: PathBuf,
    library: Library,
    windows: HashMap<Id, Window>,
    outline: Option<Outline>,
    stamp: u64,
    // Unlike window snapshots, this changes only on a saved edit.
    edits: u64,
}

impl Sidebar {
    pub fn open(path: PathBuf) -> Result<Self> {
        Ok(Self {
            library: Library::load(&path)?,
            path,
            windows: HashMap::new(),
            outline: None,
            stamp: 0,
            edits: 0,
        })
    }
    pub(crate) fn import_draft(&self) -> ImportDraft {
        ImportDraft::New(self.edits, self.library.clone())
    }
    pub(crate) fn accept_import(&mut self, draft: &mut ImportDraft) -> Result<Value> {
        let ImportDraft::Reviewed(revision, tree) = std::mem::replace(draft, ImportDraft::Closed)
        else {
            return Err("Review your selection before importing.".into());
        };
        if revision != self.edits {
            return Err(
                "Your sidebar changed. Review the import again to keep your latest edits.".into(),
            );
        }
        // The merger only appends items, so all existing bindings stay valid.
        tree.save(&self.path)?;
        self.library = tree;
        self.invalidate_rows();
        Ok(json!({}))
    }

    fn invalidate_rows(&mut self) {
        self.edits = self.edits.wrapping_add(1);
        self.outline = None;
        for window in self.windows.values_mut() {
            window.revision = 0;
            window.activity.clear();
        }
    }

    fn rendered_outline(&self, window: Id, revision: u64) -> Result<(&Window, &Outline)> {
        self.windows
            .get(&window)
            .filter(|w| revision != 0 && revision == w.revision)
            .zip(self.outline.as_ref())
            .ok_or_else(|| "The saved list changed.".into())
    }

    pub fn run(&mut self, command: Command) -> Result<Value> {
        match command {
            Command::View { window, tabs, .. } => {
                let outline = self
                    .outline
                    .get_or_insert_with(|| Outline::new(&self.library));
                self.stamp = self.stamp.wrapping_add(1).max(1);
                return Ok(self.windows.entry(window).or_default().render(
                    self.library.entries(),
                    outline,
                    &tabs,
                    self.stamp,
                ));
            }
            Command::Shortcuts { window, tabs } => {
                let outline = self
                    .outline
                    .get_or_insert_with(|| Outline::new(&self.library));
                return Ok(self.windows.entry(window).or_default().shortcuts(
                    self.library.entries(),
                    outline,
                    &tabs,
                ));
            }
            Command::Rows {
                window,
                revision,
                start,
                count,
            } => {
                let (state, outline) = self.rendered_outline(window, revision)?;
                return Ok(json!({"rows":state.rows(self.library.entries(),outline,start,count)}));
            }
            Command::Folders { window, revision } => {
                let (_, outline) = self.rendered_outline(window, revision)?;
                let entries = self.library.entries();
                let mut reply = json!({});
                reply["folders"] = outline
                    .folders
                    .iter()
                    .map(|&(entry, depth)| {
                        let item = &entries[entry];
                        json!({"id":item.id,"parent":item.parent,"depth":depth,"name":item.name})
                    })
                    .collect();
                return Ok(reply);
            }
            Command::Forget { window } => {
                self.windows.remove(&window);
                return Ok(json!({}));
            }
            Command::IsSaved { url } => {
                let outline = self
                    .outline
                    .get_or_insert_with(|| Outline::new(&self.library));
                let saved = outline
                    .matching(self.library.entries(), &url)
                    .next()
                    .is_some();
                return Ok(json!({"saved":saved}));
            }
            Command::BoundTab { window, id } => {
                let tab = self.windows.get(&window).and_then(|w| w.bound.get(&id));
                return Ok(json!({"tab":tab.copied().unwrap_or_default()}));
            }
            Command::Bind { window, id, tab } => {
                let item = self.library.get(id)?;
                if item.url.is_none() || item.is_shortcut() {
                    return Err("Select a page.".into());
                }
                self.windows.entry(window).or_default().bind(id, tab);
                return Ok(json!({}));
            }
            Command::Move { id, parent, before } => {
                self.library
                    .relocate_and_save(id, parent, before, &self.path)?;
                self.invalidate_rows();
                return Ok(json!({}));
            }
            Command::Reveal { id } => {
                if self.library.reveal_and_save(id, &self.path)? {
                    self.invalidate_rows();
                }
                let outline = self
                    .outline
                    .get_or_insert_with(|| Outline::new(&self.library));
                let index = outline
                    .locations
                    .get(&id)
                    .and_then(|pos| pos.saved)
                    .ok_or("The folder is not visible in the sidebar.")?;
                return Ok(json!({"index":index}));
            }
            Command::Toggle { id } => {
                self.library.toggle_and_save(id, &self.path)?;
                self.invalidate_rows();
                return Ok(json!({}));
            }
            _ => {}
        }
        // Only publish edits after a complete, validated replacement reached disk.
        let mut candidate = self.library.clone();
        let mut binding = None;
        let mut response = json!({});
        match command {
            Command::Add {
                parent,
                before,
                append,
                name,
                url,
                window,
                tab,
            } => {
                let id = candidate.add(parent, &name, url.as_deref())?;
                // Save in keeps an existing shortcut in place. A drop can
                // explicitly position it after the last sibling.
                if before.is_some() || append {
                    candidate.relocate(id, parent, before)?;
                }
                if let (Some(w), Some(t), Some(_)) = (window, tab, url) {
                    binding = Some((w, id, t));
                }
                response = json!({"id":id});
            }
            import @ (Command::ImportArc { .. }
            | Command::ImportArcBookmarks { .. }
            | Command::ImportChrome { .. }
            | Command::ImportChromeBookmarks { .. }
            | Command::ImportArcSidebar { .. }) => {
                let (summary, preview) = import.merge_import(&mut candidate)?;
                response = json!(summary);
                if preview {
                    return Ok(response);
                }
            }
            Command::Rename { id, name } => candidate.rename(id, &name)?,
            Command::Remove { id } => candidate.remove(id)?,
            _ => unreachable!(),
        }
        candidate.save(&self.path)?;
        let valid = candidate.ids();
        for w in self.windows.values_mut() {
            w.bound.retain(|id, _| valid.contains(id));
        }
        self.invalidate_rows();
        if let Some((w, id, t)) = binding {
            self.windows.entry(w).or_default().bind(id, t);
        }
        self.library = candidate;
        Ok(response)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    struct View<'a> {
        favorites: Vec<Row<'a>>,
        saved: Vec<Row<'a>>,
        tabs: Vec<Row<'a>>,
    }

    impl Window {
        fn view<'a>(&mut self, lib: &'a Library, tabs: &'a [Tab]) -> View<'a> {
            let outline = Outline::new(lib);
            self.activity.clear();
            let (favorites, tabs, _) = self.refresh(lib.entries(), &outline, tabs, true);
            let saved = self.rows(lib.entries(), &outline, 0, outline.saved.len());
            View {
                favorites,
                saved,
                tabs,
            }
        }
    }

    fn page(id: Id, url: &str) -> Tab {
        Tab {
            tab: id,
            url: url.into(),
            active: id == 1,
            ..Tab::default()
        }
    }

    #[test]
    fn local_bookmark_actions_never_absorb_a_live_history_or_new_tab() {
        let mut lib = Library::default();
        let links = [
            "chrome://history/",
            "chrome://newtab",
            "chrome://history?q=private",
            "chrome://history/#x",
            "chrome://newtab/../",
            "chrome://kill",
            "chrome://history@example.test",
            "chrome://settings/",
            "chrome://newtab.test/",
            "chrome-extension://wrong/newtab.html",
        ];
        let source = json!({"roots":{"other":{"type":"folder","children":links.map(
            |url| json!({"type":"url","name":"Shortcut","url":url})
        )}}});
        let summary =
            crate::chrome::merge_bookmarks(&mut lib, &source.to_string(), None, None).unwrap();
        assert_eq!((summary.pages, summary.skipped), (2, links.len() - 2));
        let shortcuts: Vec<_> = lib
            .entries()
            .iter()
            .filter(|i| i.name == "Shortcut")
            .collect();
        assert_eq!(shortcuts[0].url.as_deref(), Some("chrome://history/"));
        assert_eq!(shortcuts[1].url.as_deref(), Some("chrome://newtab/"));
        let tabs = [page(1, "chrome://newtab/"), page(2, "chrome://history/")];
        let mut window = Window::default();
        assert_eq!(window.view(&lib, &tabs).tabs.len(), 2);
        let first = shortcuts[0].id;
        lib.relocate(first, FAVORITES, None).unwrap();
        assert_eq!(window.view(&lib, &tabs).tabs.len(), 2);
        assert!(window.bound.is_empty());
        for &url in &links {
            assert!(crate::library::page_url(url).is_err());
        }
    }

    #[test]
    fn project_lookup_finds_saved_pages_inside_collapsed_folders_until_removed() {
        let path = std::env::temp_dir().join(format!("browsy-project-{}.json", std::process::id()));
        let mut model = Sidebar::open(path.clone()).unwrap();
        let project = "http://localhost:3000/editor?file=one";
        let folder = model.library.add(0, "Project pages", None).unwrap();
        let id = model.library.add(folder, "Editor", Some(project)).unwrap();
        model.library.toggle(folder).unwrap();
        let saved = |model: &mut Sidebar, url: &str| {
            let command = serde_json::from_value(json!({"op":"is_saved","url":url})).unwrap();
            model.run(command).unwrap()["saved"].as_bool().unwrap()
        };
        assert!(saved(&mut model, project));
        assert!(!saved(&mut model, "http://localhost:3000/editor?file=two"));
        assert!(!path.exists());
        assert!(model.windows.is_empty());
        model.run(Command::Remove { id }).unwrap();
        assert!(!saved(&mut model, project));
        std::fs::remove_file(path).unwrap();
    }

    fn bookmarks(preview: bool) -> Command {
        Command::ImportChromeBookmarks {
            profile: None,
            account: None,
            json: json!({"roots":{"other":{"type":"folder","children":[
                {"type":"url","name":"Project","url":"https://example.test/code"},
                {"type":"url","name":"Personal","url":"file:///unavailable"},
                {"type":"url","name":"Duplicate","url":"https://example.test/code"}
            ]}}})
            .to_string(),
            preview,
        }
    }

    #[test]
    fn chrome_profiles_keep_the_same_paths_and_urls_separate_across_restarts() {
        let path =
            std::env::temp_dir().join(format!("browsy-profiles-{}.json", std::process::id()));
        let mut sidebar = Sidebar::open(path.clone()).unwrap();
        let from_profile = |profile: &str, page: &str| {
            let store = |url: &str| {
                json!({"roots":{"other":{"type":"folder","name":"Work","children":[
                    {"type":"url","name":"Docs","url":url}
                ]}}})
                .to_string()
            };
            serde_json::from_value(json!({
                "op":"import_chrome_bookmarks","profile":profile,"preview":true,
                "json":store("https://docs.test"),"account":store(page)
            }))
            .unwrap()
        };
        let first = |profile: &str| from_profile(profile, "https://docs.test/");
        let mut roots = HashSet::new();
        for (profile, name) in [
            ("Default", "From Chrome"),
            ("Profile 2", "From Chrome · Profile 2"),
            ("Profile 10", "From Chrome · Profile 10"),
        ] {
            let mut draft = sidebar.import_draft();
            let review = draft.review(first(profile)).unwrap();
            assert_eq!(review["destination"], name);
            assert_eq!(review["pages"], 1);
            assert_eq!(review["skipped"], 1);
            let id = review["folder"].as_u64().unwrap();
            assert!(roots.insert(id));
            sidebar.accept_import(&mut draft).unwrap();
            let root = sidebar.library.get(id).unwrap();
            assert_eq!(root.name, name);
            assert!(root.collapsed);
        }
        let mut sidebar = Sidebar::open(path.clone()).unwrap();
        for profile in ["Default", "Profile 2", "Profile 10"] {
            assert!(sidebar.import_draft().review(first(profile)).is_err());
        }
        for bad in [
            "",
            "Not a profile",
            "Profile ",
            "Profile 7/..",
            "Profile 1\n",
            "Profile ９",
            &"Profile 1".repeat(8),
        ] {
            assert!(sidebar.import_draft().review(first(bad)).is_err());
        }
        let mut draft = sidebar.import_draft();
        let review = draft
            .review(from_profile("Profile 2", "https://new.test/"))
            .unwrap();
        assert_eq!(review["destination"], "From Chrome · Profile 2");
        assert_eq!(review["pages"], 1);
        assert_eq!(review["folders"], 0);
        sidebar.accept_import(&mut draft).unwrap();
        for id in roots {
            let shelf = &sidebar.library;
            let work = shelf
                .entries()
                .iter()
                .find(|item| item.parent == id && item.name == "Work")
                .unwrap();
            let pages: Vec<_> = shelf
                .entries()
                .iter()
                .filter(|item| item.parent == work.id)
                .map(|item| item.url.as_deref().unwrap())
                .collect();
            if review["folder"] == id {
                assert_eq!(pages, ["https://docs.test/", "https://new.test/"]);
            } else {
                assert_eq!(pages, ["https://docs.test/"]);
            }
        }
        assert!(sidebar.windows.is_empty());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn revealing_an_import_expands_only_its_path_and_preserves_tabs() {
        let path = std::env::temp_dir().join(format!("browsy-show-{}.json", std::process::id()));
        let mut sidebar = Sidebar::open(path.clone()).unwrap();
        let mut draft = sidebar.import_draft();
        let id = draft.review(bookmarks(true)).unwrap()["folder"]
            .as_u64()
            .unwrap();
        sidebar.accept_import(&mut draft).unwrap();
        let subfolder = sidebar.library.children(id).next().unwrap().id;
        let page = sidebar.library.children(subfolder).next().unwrap().id;
        sidebar
            .run(Command::Bind {
                window: 42,
                id: page,
                tab: 21,
            })
            .unwrap();
        let reveal =
            |id: Id| serde_json::from_value::<Command>(json!({"op":"reveal","id":id})).unwrap();
        let before = std::fs::read(&path).unwrap();
        assert!(sidebar.run(reveal(page)).is_err());
        assert!(sidebar.run(reveal(0)).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), before);
        let result = sidebar.run(reveal(id)).unwrap();
        let saved = Library::load(&path).unwrap();
        assert!(!saved.get(id).unwrap().collapsed);
        assert!(saved.get(subfolder).unwrap().collapsed);
        let outline = Outline::new(&saved);
        let visible = outline.saved[result["index"].as_u64().unwrap() as usize].entry;
        assert_eq!(saved.entries()[visible].id, id);
        let revision = sidebar.edits;
        assert_eq!(sidebar.run(reveal(id)).unwrap(), result);
        assert_eq!(sidebar.edits, revision);
        // A user can move the folder during the success step.
        sidebar.run(Command::Toggle { id }).unwrap();
        let before = sidebar.library.clone();
        assert!(
            sidebar
                .library
                .reveal_and_save(subfolder, &path.join("missing"))
                .is_err()
        );
        assert_eq!(before, sidebar.library);
        let index = sidebar.run(reveal(subfolder)).unwrap()["index"]
            .as_u64()
            .unwrap();
        assert_eq!(index, result["index"].as_u64().unwrap() + 1);
        let saved = Library::load(&path).unwrap();
        assert!(!saved.get(id).unwrap().collapsed);
        assert!(!saved.get(subfolder).unwrap().collapsed);
        assert_eq!(sidebar.windows[&42].bound[&page], 21);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn a_background_review_is_disposable_and_can_only_be_saved_once() {
        let path = std::env::temp_dir().join(format!("browsy-review-{}.json", std::process::id()));
        let mut sidebar = Sidebar::open(path.clone()).unwrap();
        let before = sidebar.library.clone();
        let review = |mut draft: ImportDraft| {
            std::thread::spawn(move || {
                let summary = draft.review(bookmarks(true)).unwrap();
                assert!(summary["folder"].as_u64().is_some());
                assert_eq!(
                    summary,
                    json!({"pages":1,"folders":1,"skipped":2,"examples":["Project"],
                           "destination":"From Chrome","folder":summary["folder"]})
                );
                draft
            })
            .join()
            .unwrap()
        };
        drop(review(sidebar.import_draft()));
        let mut draft = review(sidebar.import_draft());
        // Rendering a new tab during review is independent of the saved tree.
        sidebar
            .run(Command::View {
                window: 8,
                tabs: vec![],
                revision: 0,
            })
            .unwrap();
        assert!(!path.exists());
        assert_eq!(sidebar.library, before);
        sidebar.accept_import(&mut draft).unwrap();
        let saved = Library::load(&path).unwrap();
        assert_eq!(saved, sidebar.library);
        assert_ne!(saved, before);
        assert!(sidebar.accept_import(&mut draft).is_err());
        assert!(sidebar.import_draft().review(bookmarks(true)).is_err());
        assert_eq!(saved, Library::load(&path).unwrap());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn a_stale_or_incomplete_review_cannot_overwrite_newer_sidebar_edits() {
        let path = std::env::temp_dir().join(format!("browsy-stale-{}.json", std::process::id()));
        let mut sidebar = Sidebar::open(path.clone()).unwrap();
        let mut draft = sidebar.import_draft();
        assert!(sidebar.accept_import(&mut draft).is_err());
        for invalid in [
            bookmarks(false),
            Command::ImportChromeBookmarks {
                json: json!({"roots":{"other":{"type":"folder","children":[
                    {"type":"url","name":"Local","url":"https://example.test/would-leak"}
                ]}}})
                .to_string(),
                profile: Some("Default".into()),
                account: Some("{".into()),
                preview: true,
            },
            Command::Remove { id: 2 },
            Command::ImportArcSidebar {
                json: "{".into(),
                bookmarks: vec![],
                preview: true,
            },
        ] {
            let mut bad = sidebar.import_draft();
            assert!(bad.review(invalid).is_err());
            assert!(sidebar.accept_import(&mut bad).is_err());
        }
        assert!(!path.exists());
        let mut draft = sidebar.import_draft();
        draft.review(bookmarks(true)).unwrap();
        sidebar
            .run(Command::Rename {
                id: 2,
                name: "New name".into(),
            })
            .unwrap();
        let saved = sidebar.library.clone();
        assert!(sidebar.accept_import(&mut draft).is_err());
        assert_eq!(sidebar.library, saved);
        assert_eq!(Library::load(&path).unwrap(), saved);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn arc_bookmark_exports_review_and_reveal_only_the_bookmarks_group() {
        let path =
            std::env::temp_dir().join(format!("browsy-arc-html-{}.json", std::process::id()));
        let mut sidebar = Sidebar::open(path.clone()).unwrap();
        let before = sidebar.library.clone();
        let import = |html: &str| {
            serde_json::from_value(json!({"op":"import_arc_bookmarks","html":html,"preview":true}))
                .unwrap()
        };
        let html = r#"<!DOCTYPE NETSCAPE-Bookmark-file-1>
            <DL><p><DT><H3>Reading</H3><DL><p>
            <DT><A HREF="https://DOCS.test">Guide</A>
            <DT><A HREF="https://docs.test/">Duplicate</A>
            <DT><A HREF="chrome://history/">Internal</A>
            </DL><p></DL><p>"#;
        for invalid in [
            "# Arc Data Export\n- [Markdown](https://wrong.test)",
            "<html>\n\n[Markdown](https://wrong.test)",
            html.trim_end_matches("</DL><p>"),
        ] {
            let mut bad = sidebar.import_draft();
            let error = bad.review(import(invalid)).unwrap_err();
            assert!(error.contains("HTML") && !error.contains("Chrome"));
            assert!(sidebar.accept_import(&mut bad).is_err());
        }
        let counts = sidebar.run(import(html)).unwrap();
        assert_eq!(counts, json!({"pages":1,"folders":2,"skipped":2}));
        let mut draft = sidebar.import_draft();
        let review = draft.review(import(html)).unwrap();
        assert_eq!(review["examples"], json!(["Guide"]));
        assert_eq!(review["destination"], "From Arc › Bookmarks");
        let id = review["folder"].as_u64().unwrap();
        assert_eq!(sidebar.library, before);
        assert!(!path.exists());
        sidebar.accept_import(&mut draft).unwrap();
        let mut sidebar = Sidebar::open(path.clone()).unwrap();
        let saved = sidebar.library.clone();
        let bookmarks = saved.get(id).unwrap();
        assert_eq!(bookmarks.name, "Bookmarks");
        assert_eq!(saved.get(bookmarks.parent).unwrap().name, "From Arc");
        let reading = saved.children(id).next().unwrap();
        assert_eq!(reading.name, "Reading");
        assert_eq!(saved.children(reading.id).next().unwrap().name, "Guide");
        assert!(sidebar.import_draft().review(import(html)).is_err());
        let extra = html.replace("DOCS.test", "more.test");
        let review = sidebar.import_draft().review(import(&extra)).unwrap();
        assert_eq!(review["folder"], id);
        assert_eq!(review["folders"], 0);
        assert_eq!(review["pages"], 1);
        assert_eq!(Library::load(&path).unwrap(), saved);
        sidebar.run(Command::Reveal { id }).unwrap();
        assert!(!sidebar.library.get(bookmarks.parent).unwrap().collapsed);
        assert!(!sidebar.library.get(id).unwrap().collapsed);
        assert!(sidebar.library.get(reading.id).unwrap().collapsed);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn chrome_preview_is_read_only_and_failed_imports_are_atomic() {
        let path = std::env::temp_dir().join(format!("browsy-chrome-{}.json", std::process::id()));
        let mut model = Sidebar::open(path.clone()).unwrap();
        let before = model.library.clone();
        let import = |html: &str, preview| {
            serde_json::from_value(json!({"op":"import_chrome","html":html,"preview":preview}))
                .unwrap()
        };
        let html = r#"<!DOCTYPE NETSCAPE-Bookmark-file-1>
            <DL><p><DT><H3>Dev</H3><DL><p>
            <DT><A HREF="https://example.test">Docs</A>
            <DT><A HREF="file:///private">Local</A>
            </DL><p></DL><p>"#;
        let preview = model.run(import(html, true)).unwrap();
        assert_eq!(preview, json!({"pages":1,"folders":1,"skipped":1}));
        let exported = |profile: &str| {
            serde_json::from_value(json!({
                "op":"import_chrome","html":html,"profile":profile,"preview":true
            }))
            .unwrap()
        };
        assert!(model.import_draft().review(exported("Unknown")).is_err());
        let selected = model.import_draft().review(exported("Profile 2")).unwrap();
        assert_eq!(selected["destination"], "From Chrome · Profile 2");
        let generic = model.import_draft().review(import(html, true)).unwrap();
        assert_eq!(generic["destination"], "From Chrome");
        assert_eq!(before, model.library);
        assert!(!path.exists());
        assert_eq!(model.run(import(html, false)).unwrap(), preview);
        let saved = Library::load(&path).unwrap();
        assert_eq!(saved, model.library);
        assert!(model.run(import(html, false)).is_err());
        let truncated = html
            .replace("example.test", "new.test")
            .replace("</DL>", "");
        assert!(model.run(import(&truncated, false)).is_err());
        assert_eq!(saved, model.library);
        assert_eq!(saved, Library::load(&path).unwrap());
        std::fs::remove_file(path).unwrap();
    }
    #[test]
    fn favorites_sleep_and_duplicate_tabs_remain_selectable() {
        let library = Library::default();
        let mut window = Window::default();
        let tabs = [
            page(1, "https://mail.google.com/"),
            page(2, "https://mail.google.com/"),
        ];
        let v = window.view(&library, &tabs);
        assert!(v.favorites[0].active);
        assert_eq!(v.tabs.len(), 1);
        assert_eq!(v.tabs[0].tab, 2);
        let nav = [page(1, "https://mail.google.com/mail/inbox")];
        assert_eq!(window.view(&library, &nav).favorites[0].tab, 1);
        assert_eq!(window.view(&library, &[]).favorites[0].tab, 0);
    }
    #[test]
    fn navigation_to_another_saved_page_on_the_same_site_follows_the_exact_link() {
        let mut library = Library::default();
        let a = "https://github.com/example/editor";
        let b = "https://github.com/example/renderer";
        library.add(0, "Editor", Some(a)).unwrap();
        library.add(0, "Renderer", Some(b)).unwrap();
        let mut w = Window::default();
        for (address, expected) in [
            ("https://github.com/", "GitHub"),
            (a, "Editor"),
            ("https://github.com/example/editor/issues", "Editor"),
            (b, "Renderer"),
            (a, "Editor"),
            ("https://github.com/", "GitHub"),
        ] {
            let tabs = [page(1, address)];
            let v = w.view(&library, &tabs);
            let open: Vec<_> = v
                .saved
                .iter()
                .filter(|r| r.tab != 0)
                .map(|r| r.name)
                .collect();
            assert_eq!(open, [expected], "{address}");
            assert!(v.tabs.is_empty());
        }
        // A second tab reaching an occupied shortcut must stay accessible.
        let tabs = [page(1, a), page(2, b)];
        w.view(&library, &tabs);
        let tabs = [page(1, b), page(2, b)];
        let v = w.view(&library, &tabs);
        assert_eq!(v.saved.last().unwrap().tab, 2);
        assert_eq!(v.tabs.len(), 1);
        assert!(v.tabs[0].active);
    }

    #[test]
    fn cross_origin_navigation_frees_the_favorite_and_keeps_the_tab() {
        let library = Library::default();
        let mut window = Window::default();
        for address in [
            "https://mail.google.com/",
            "https://mail.google.com/mail/u/0",
        ] {
            let tabs = [page(1, address)];
            assert_eq!(window.view(&library, &tabs).favorites[0].tab, 1);
        }
        for address in [
            "https://mail.google.com.example.org/",
            "http://mail.google.com/",
            "https://mail.google.com:8080/",
            "blob:https://mail.google.com/fixture",
        ] {
            let tabs = [page(1, address)];
            let v = window.view(&library, &tabs);
            assert_eq!(v.favorites[0].tab, 0);
            assert_eq!(v.tabs[0].tab, 1);
            let back = [page(1, "https://mail.google.com/")];
            assert_eq!(window.view(&library, &back).favorites[0].tab, 1);
        }
    }

    #[test]
    fn google_pins_follow_only_their_own_sign_in_handoff() {
        let library = Library::default();
        let mut w = Window::default();
        let mail = "https://accounts.google.com/v3/signin/identifier?service=mail&continue=https%3A%2F%2Fmail.google.com%2Fmail%2Fu%2F0";
        let calendar = "https://accounts.google.com/v3/signin/identifier?continue=https%3A%2F%2Fcalendar.google.com%2Fcalendar%2Fu%2F0&service=cl";
        let initial = [
            page(1, "https://mail.google.com/"),
            page(2, "https://calendar.google.com/"),
        ];
        w.view(&library, &initial);
        for (first, second) in [
            (mail, calendar),
            (
                "https://workspace.google.com/products/gmail/",
                "https://workspace.google.com/products/calendar/",
            ),
            (
                "https://mail.google.com/mail/u/0/#inbox",
                "https://calendar.google.com/calendar/u/0/r",
            ),
        ] {
            let tabs = [page(1, first), page(2, second)];
            let v = w.view(&library, &tabs);
            assert_eq!((v.favorites[0].tab, v.favorites[1].tab), (1, 2));
            assert!(v.tabs.is_empty());
        }
        for wrong in [
            "https://accounts.google.com/v3/signin/identifier?service=mail&continue=https://mail.google.com.invalid/",
            "https://accounts.google.com/v3/signin/identifier?service=mail&continue=https://calendar.google.com/",
            "https://accounts.google.com/v3/signin/identifier?service=mail&continue=invalid&continue=https://mail.google.com/",
            "https://accounts.google.com/v3/signin/identifier?service=mail",
            "https://accounts.google.com/other?service=mail&continue=https://mail.google.com/",
            "https://accounts.google.com.evil.test/signin/?service=mail&continue=https://mail.google.com/",
            "http://accounts.google.com/signin/?service=mail&continue=https://mail.google.com/",
            "https://accounts.google.com:8443/signin/?service=mail&continue=https://mail.google.com/",
            "https://workspace.google.com/products/calendar-test/",
        ] {
            w.view(&library, &initial);
            let tabs = [page(1, wrong)];
            let v = w.view(&library, &tabs);
            assert!(v.favorites.iter().all(|p| p.tab == 0), "{wrong}");
            assert_eq!(v.tabs[0].tab, 1);
        }
    }

    #[test]
    fn restored_app_pages_reconnect_without_hiding_exact_or_duplicate_tabs() {
        let mut library = Library::default();
        let project = "https://chatgpt.com/c/saved-thread";
        library.add(0, "Thread", Some(project)).unwrap();
        let tabs = [
            page(6, "https://chatgpt.com/c/other-thread"),
            page(1, "https://chatgpt.com/c/active-thread"),
            page(2, "https://mail.google.com/mail/u/0/#inbox"),
            page(3, "https://calendar.google.com/calendar/u/0/r/week"),
            page(4, "https://claude.ai/chat/restored-thread"),
            page(5, project),
        ];
        let restored = Window::default().view(&library, &tabs);
        assert_eq!(
            restored
                .favorites
                .iter()
                .map(|row| row.tab)
                .collect::<Vec<_>>(),
            [2, 3, 1, 4]
        );
        assert!(restored.favorites[2].active);
        assert_eq!(restored.saved.last().unwrap().tab, 5);
        assert_eq!(
            restored.tabs.iter().map(|row| row.tab).collect::<Vec<_>>(),
            [6]
        );

        // A restored exact address takes priority over any in-app destination.
        let tabs = [
            page(1, project),
            page(2, "https://chatgpt.com/c/other"),
            page(3, "https://chatgpt.com/"),
        ];
        let exact = Window::default().view(&library, &tabs);
        assert_eq!(exact.favorites[2].tab, 3);
        assert_eq!(exact.tabs[0].tab, 2);
        let sign_in = [page(
            1,
            "https://accounts.google.com/v3/signin/identifier?service=cl&continue=https%3A%2F%2Fcalendar.google.com%2Fcalendar%2F",
        )];
        let account = Window::default().view(&library, &sign_in);
        assert_eq!(account.favorites[1].tab, 1);
        assert!(account.tabs.is_empty());
    }

    #[test]
    fn duplicate_home_pins_bind_once_in_display_order_including_collapsed_shortcuts() {
        let mut library = Library::default();
        let home = "https://mail.google.com/";
        // Saving a link in another folder and moving it to Favorites can
        // create two pins for one home page, even though Add deduplicates.
        let second = library.add(0, "Work inbox", Some(home)).unwrap();
        library.relocate(second, FAVORITES, None).unwrap();
        let pins: Vec<_> = library
            .children(FAVORITES)
            .filter(|item| item.url.as_deref() == Some(home))
            .map(|item| item.id)
            .collect();
        assert_eq!(pins.len(), 2);
        assert_eq!(pins[1], second);
        let entries = library.entries();
        let outline = Outline::new(&library);
        let mut tabs = [
            page(2, "https://mail.google.com/mail/u/1/"),
            page(1, "https://mail.google.com/mail/u/0/"),
            page(3, "https://mail.google.com/mail/u/2/"),
        ];
        let check = |reply: &Value| {
            let favorites = reply["favorites"].as_array().unwrap();
            for (id, tab) in [(pins[0], 1), (pins[1], 2)] {
                let pin = favorites.iter().find(|pin| pin["id"] == id).unwrap();
                assert_eq!(pin["tab"], tab);
            }
            assert_eq!(reply["tabs"].as_array().unwrap().len(), 1);
            assert_eq!(reply["tabs"][0]["tab"], 3);
        };
        let mut visible = Window::default();
        let mut hidden = Window::default();
        let first = visible.render(entries, &outline, &tabs, 1);
        let shortcuts = hidden.shortcuts(entries, &outline, &tabs);
        check(&first);
        check(&shortcuts);
        assert_eq!(first["selected_item"], pins[0]);
        tabs[1].name = "Inbox (42)".into();
        tabs[2].name = "Another mailbox".into();
        let next = visible.render(entries, &outline, &tabs, 2);
        check(&next);
        assert_eq!(next["favorites"], first["favorites"]);
        assert_eq!(next["tabs"][0]["name"], tabs[2].name);
        assert_eq!(hidden.shortcuts(entries, &outline, &tabs), shortcuts);
        let expanded = hidden.render(entries, &outline, &tabs, 1);
        assert_eq!(expanded["favorites"], next["favorites"]);
        assert_eq!(expanded["tabs"], next["tabs"]);
    }

    #[test]
    fn stable_selection_matches_repeated_full_refreshes() {
        let mut library = Library::default();
        let second = library
            .add(0, "Work", Some("https://mail.google.com/"))
            .unwrap();
        library.relocate(second, FAVORITES, None).unwrap();
        let entries = library.entries();
        let outline = Outline::new(&library);
        let mut tabs = vec![
            page(1, "https://example.com/"),
            page(2, "https://mail.google.com/mail/u/0/#inbox"),
            page(3, "https://calendar.google.com/calendar/u/0/r/week"),
            page(4, "https://mail.google.com/mail/u/1/"),
            page(5, "https://mail.google.com/mail/u/2/"),
            page(6, "https://github.com/"),
            page(7, "https://chatgpt.com/"),
        ];
        tabs[5].loading = true;
        tabs.extend((8..=100).map(|i| page(i, &format!("https://example.com/{i}"))));
        let mut window = Window::default();
        let mut cached = window.render(entries, &outline, &tabs, 1);
        assert_eq!(cached["stable_selection"], true);
        assert_eq!(cached["favorites"][0]["tab"], 2);
        assert_eq!(cached["favorites"][1]["tab"], 3);
        let bindings = window.bound.clone();
        let activity = window.activity.clone();
        assert!(!activity.is_empty());
        for (i, next) in [100, 2, 3, 4, 5, 7, 1, 5, 2, 100].into_iter().enumerate() {
            for t in &mut tabs {
                t.active = t.tab == next;
            }
            // Reproduce only the local edits available to the native sidebar.
            let mut item = Value::Null;
            let mut changed = 0;
            for section in ["favorites", "tabs"] {
                for row in cached[section].as_array_mut().unwrap() {
                    let active = row["tab"] == next;
                    if row["active"] != active {
                        row["active"] = json!(active);
                        changed += 1;
                    }
                    if active && section == "favorites" {
                        item = row["id"].clone();
                    }
                }
            }
            assert_eq!(changed, 2);
            cached["selection"] = json!(next);
            cached["selected_item"] = item;
            let full = window.render(entries, &outline, &tabs, i as u64 + 2);
            assert_eq!(full, cached, "switch to tab {next}");
            assert_eq!(window.bound, bindings);
            assert_eq!(window.activity, activity);
        }
    }

    #[test]
    fn unstable_selection_can_reassign_a_home_pin_behind_an_occupied_exact_link() {
        let mut library = Library::default();
        let starred = "https://mail.google.com/mail/u/0/#starred";
        let saved = library.add(0, "Starred", Some(starred)).unwrap();
        let entries = library.entries();
        let outline = Outline::new(&library);
        let mut tabs = [
            page(2, starred),
            page(1, starred),
            page(3, "https://mail.google.com/mail/u/0/#inbox"),
        ];
        let mut window = Window::default();
        let first = window.render(entries, &outline, &tabs, 1);
        assert_eq!(window.bound[&saved], 2);
        assert_eq!(first["favorites"][0]["tab"], 1);
        assert_eq!(first["tabs"][0]["tab"], 3);
        assert_eq!(first["stable_selection"], false);
        tabs[1].active = false;
        tabs[2].active = true;
        let switched = window.render(entries, &outline, &tabs, 2);
        assert_eq!(window.bound[&saved], 2);
        assert_eq!(switched["favorites"][0]["tab"], 3);
        assert_eq!(switched["tabs"][0]["tab"], 1);
        assert_eq!(switched["stable_selection"], true);
    }

    #[test]
    fn stable_selection_excludes_saved_rows_and_ambiguous_snapshots() {
        let mut library = Library::default();
        let folder = library.children(0).next().unwrap().id;
        let visible = |library: &Library, tabs: &[Tab]| {
            Window::default().render(library.entries(), &Outline::new(library), tabs, 1)
        };
        let saved = [page(1, "https://github.com/")];
        assert_eq!(visible(&library, &saved)["stable_selection"], false);
        library.toggle(folder).unwrap();
        assert_eq!(visible(&library, &saved)["stable_selection"], false);
        let url = "https://example.com/";
        let mut tabs = [page(1, url), page(2, url)];
        assert_eq!(visible(&library, &tabs)["stable_selection"], true);
        tabs[0].active = false;
        assert_eq!(visible(&library, &tabs)["stable_selection"], false);
        tabs[0].active = true;
        tabs[1].active = true;
        assert_eq!(visible(&library, &tabs)["stable_selection"], false);
        tabs[1].active = false;
        tabs[1].tab = 1;
        assert_eq!(visible(&library, &tabs)["stable_selection"], false);
        tabs[1].tab = 0;
        assert_eq!(visible(&library, &tabs)["stable_selection"], false);
    }

    #[test]
    fn exact_urls_take_priority_over_duplicate_home_pins_on_restore() {
        let mut library = Library::default();
        let home = "https://mail.google.com/";
        let saved = "https://mail.google.com/mail/u/0/#starred";
        let second = library.add(0, "Work inbox", Some(home)).unwrap();
        library.relocate(second, FAVORITES, None).unwrap();
        let starred = library.add(0, "Starred", Some(saved)).unwrap();
        let tabs = [
            page(2, "https://mail.google.com/mail/u/1/"),
            page(1, "https://mail.google.com/mail/u/0/"),
            page(3, saved),
            page(4, home),
        ];
        let view = Window::default().view(&library, &tabs);
        assert_eq!(view.favorites[0].tab, 4);
        let pin = view.favorites.iter().find(|row| row.id == second).unwrap();
        assert_eq!(pin.tab, 1);
        assert!(pin.active);
        let link = view.saved.iter().find(|row| row.id == starred).unwrap();
        assert_eq!(link.tab, 3);
        assert_eq!(view.tabs.len(), 1);
        assert_eq!(view.tabs[0].tab, 2);
    }

    #[test]
    fn active_child_is_indicated_when_collapsed() {
        let mut library = Library::default();
        let id = library.children(0).next().unwrap().id;
        library.toggle(id).unwrap();
        let tabs = [
            page(1, "https://github.com/"),
            page(2, "https://example.com/"),
        ];
        let v = Window::default().view(&library, &tabs);
        assert_eq!(v.saved.len(), 1);
        assert!(v.saved[0].collapsed && v.saved[0].active);
        assert_eq!(v.tabs[0].tab, 2);
    }

    #[test]
    fn selecting_a_link_follows_navigation_but_is_stable_across_folder_toggles() {
        let mut library = Library::default();
        let mut window = Window::default();
        let folder = library.children(0).next().unwrap().id;
        let github = library.children(folder).next().unwrap().id;
        let gmail = library.children(FAVORITES).next().unwrap().id;
        let mut render = |lib: &Library, url: &str| {
            window.render(lib.entries(), &Outline::new(lib), &[page(1, url)], 1)
        };
        let open = render(&library, "https://github.com/");
        assert_eq!(open["selected_item"], github);
        assert_eq!(open["selected_saved"], 1);
        library.toggle(folder).unwrap();
        let closed = render(&library, "https://github.com/project");
        assert_eq!(closed["selected_item"], github);
        assert_eq!(closed["selected_saved"], 0);
        let pinned = render(&library, "https://mail.google.com/mail/u/0/");
        assert_eq!(pinned["selected_item"], gmail);
        assert!(pinned["selected_saved"].is_null());
        let live = render(&library, "https://other.invalid/");
        assert_eq!(live["selection"], 1);
        assert!(live["selected_item"].is_null());
    }

    #[test]
    fn creating_a_duplicate_sibling_folder_fails_without_writing() {
        let path = std::env::temp_dir().join(format!("browsy-folder-{}.json", std::process::id()));
        let mut model = Sidebar::open(path.clone()).unwrap();
        let original = model.library.clone();
        let code = original.children(0).next().unwrap().id;
        let create = |parent| {
            serde_json::from_value(json!({"op":"add","parent":parent,"name":"  Code "})).unwrap()
        };
        let error = model.run(create(0)).unwrap_err();
        assert_eq!(error, "A folder with this name already exists here.");
        assert!(!path.exists());
        assert_eq!(model.library, original);

        model.run(create(code)).unwrap();
        std::fs::remove_file(path).unwrap();
        assert_eq!(model.library.children(code).last().unwrap().name, "Code");
    }

    fn assert_folder_edit_rejected(command: Command, message: &str) {
        let path = std::env::temp_dir().join(format!(
            "browsy-conflict-{}-{:?}.json",
            std::process::id(),
            std::thread::current().id()
        ));
        let original: Library = serde_json::from_value(json!({"next": 5, "entries": [
            {"id": 2, "parent": 0, "name": "Code"},
            {"id": 3, "parent": 0, "name": "Work"},
            {"id": 4, "parent": 3, "name": "Code"}
        ]}))
        .unwrap();
        original.save(&path).unwrap();
        let mut model = Sidebar::open(path.clone()).unwrap();
        let result = model.run(command);
        let saved = Library::load(&path).unwrap();
        std::fs::remove_file(path).unwrap();
        assert_eq!(result.unwrap_err(), message);
        assert_eq!(model.library, original);
        assert_eq!(saved, original);
    }

    #[test]
    fn duplicate_folder_rename_checks_the_cleaned_name() {
        assert_folder_edit_rejected(
            Command::Rename {
                id: 3,
                name: "  Co\nde ".into(),
            },
            "A folder with this name already exists here.",
        );
    }

    #[test]
    fn duplicate_folder_move_checks_the_destination() {
        assert_folder_edit_rejected(
            Command::Move {
                id: 4,
                parent: 0,
                before: Some(2),
            },
            "A folder with this name already exists here.",
        );
    }

    #[test]
    fn duplicate_folder_dissolve_identifies_the_conflicting_subfolder() {
        assert_folder_edit_rejected(
            Command::Remove { id: 3 },
            "Rename one of the “Code” folders before dissolving “Work”.",
        );
    }

    #[test]
    fn legacy_duplicate_folders_can_be_reordered_and_renamed_without_losing_pages() {
        let path = std::env::temp_dir().join(format!("browsy-legacy-{}.json", std::process::id()));
        let original: Library = serde_json::from_value(json!({"next": 5, "entries": [
            {"id": 2, "parent": 0, "name": "Work"},
            {"id": 3, "parent": 2, "name": "Work"},
            {"id": 4, "parent": 2, "name": "Work"}
        ]}))
        .unwrap();
        original.save(&path).unwrap();
        let mut library = Library::load(&path).unwrap();
        std::fs::remove_file(path).unwrap();
        assert!(library.remove(2).is_err());
        assert_eq!(library, original);
        library.rename(3, " Work ").unwrap();
        library.relocate(4, 2, Some(3)).unwrap();
        library.rename(4, "work").unwrap();
        let page = library
            .add(0, "Work", Some("https://example.test/"))
            .unwrap();
        library.relocate(page, 2, None).unwrap();
        library.rename(page, "work").unwrap();
        library.remove(2).unwrap();
        assert_eq!(
            library.children(0).map(|item| item.id).collect::<Vec<_>>(),
            [4, 3, page]
        );
    }

    #[test]
    fn saving_an_existing_page_only_repositions_it_for_an_explicit_drop() {
        let path = std::env::temp_dir().join(format!("browsy-append-{}.json", std::process::id()));
        let mut model = Sidebar::open(path.clone()).unwrap();
        let original = model.library.clone();
        let code = original.children(0).next().unwrap().id;
        let github = original.children(code).next().unwrap().id;
        let binding = || Command::BoundTab {
            window: 3,
            id: github,
        };
        let mut add = json!({"op":"add","parent":code,"url":"https://github.com",
            "name":"Another tab","window":3,"tab":1});
        let command = |value: &Value| serde_json::from_value(value.clone()).unwrap();
        let saved = model.run(command(&add)).unwrap();
        assert_eq!(saved["id"], github);
        assert_eq!(model.library, original);

        add["tab"] = json!(2);
        add["before"] = json!(9000);
        assert!(model.run(command(&add)).is_err());
        assert_eq!(model.run(binding()).unwrap()["tab"], 1);
        assert_eq!(Library::load(&path).unwrap(), original);

        add["before"] = Value::Null;
        add["append"] = json!(true);
        let dropped = model.run(command(&add)).unwrap();
        let restored = Library::load(&path).unwrap();
        std::fs::remove_file(path).unwrap();
        assert_eq!(dropped["id"], github);
        assert_eq!(restored.children(code).last().unwrap().id, github);
        assert_eq!(
            restored.children(code).count(),
            original.children(code).count()
        );
        assert_eq!(restored.get(github).unwrap().name, "GitHub");
        assert_eq!(model.run(binding()).unwrap()["tab"], 2);
    }

    #[test]
    fn saving_at_a_drop_point_is_atomic_and_preserves_the_live_tab() {
        let path = std::env::temp_dir().join(format!("browsy-drop-{}.json", std::process::id()));
        let mut model = Sidebar::open(path.clone()).unwrap();
        let code = model.library.children(0).next().unwrap().id;
        let first = model.library.children(code).next().unwrap().id;
        let add = |before| Command::Add {
            parent: code,
            before: Some(before),
            append: false,
            name: "Local".into(),
            url: Some("http://localhost:4040/".into()),
            window: Some(3),
            tab: Some(1),
        };
        assert!(model.run(add(9000)).is_err());
        assert!(!path.exists());
        let id = model.run(add(first)).unwrap()["id"].as_u64().unwrap();
        let view = model
            .run(Command::View {
                window: 3,
                tabs: vec![page(1, "http://localhost:4040/page")],
                revision: 0,
            })
            .unwrap();
        assert_eq!(rows(&mut model, 3, &view, 1, 1).unwrap()[0]["tab"], 1);
        assert_eq!(view["tabs"].as_array().unwrap().len(), 0);
        assert_eq!(
            Library::load(&path)
                .unwrap()
                .children(code)
                .next()
                .unwrap()
                .id,
            id
        );
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn a_move_reuses_link_data_and_rolls_back_order_and_parent_on_write_failure() {
        use std::fs;
        let path = std::env::temp_dir().join(format!("browsy-move-{}.json", std::process::id()));
        let mut model = Sidebar::open(path.clone()).unwrap();
        let code = model.library.children(0).next().unwrap().id;
        let github = model.library.children(code).next().unwrap().id;
        let last = model.library.children(code).last().unwrap().id;
        let first = model.library.children(FAVORITES).next().unwrap().id;
        let original = model.library.clone();
        let move_page = || Command::Move {
            id: github,
            parent: FAVORITES,
            before: Some(first),
        };
        fs::create_dir(&path).unwrap();
        let failed = model.run(move_page());
        fs::remove_dir(&path).unwrap();
        assert!(failed.is_err());
        assert_eq!(model.library, original);
        let address = |lib: &Library| lib.get(last).unwrap().url.as_ref().unwrap().as_ptr();
        let untouched = address(&model.library);
        model.run(move_page()).unwrap();
        let saved = Library::load(&path).unwrap();
        fs::remove_file(path).unwrap();
        assert_eq!(saved, model.library);
        assert_eq!(saved.children(FAVORITES).next().unwrap().id, github);
        assert_eq!(address(&model.library), untouched, "Cloned unrelated links");
    }

    #[test]
    fn folding_is_compact_and_a_failed_snapshot_preserves_the_open_folder() {
        use std::fs;
        let path = std::env::temp_dir().join(format!("browsy-fold-{}.json", std::process::id()));
        let mut model = Sidebar::open(path.clone()).unwrap();
        let id = model.library.children(0).next().unwrap().id;
        let before = model.library.clone();
        fs::create_dir(&path).unwrap();
        let failed = model.run(Command::Toggle { id });
        fs::remove_dir(&path).unwrap();
        assert!(failed.is_err());
        assert_eq!(model.library, before);
        model.run(Command::Toggle { id }).unwrap();
        let bytes = fs::read(&path).unwrap();
        let saved = Library::load(&path).unwrap();
        fs::remove_file(&path).unwrap();
        assert!(saved.get(id).unwrap().collapsed);
        assert_eq!(saved, model.library);
        assert_eq!(bytes.len(), serde_json::to_vec(&saved).unwrap().len());
    }

    fn rows(
        model: &mut Sidebar,
        window: Id,
        view: &Value,
        start: usize,
        count: usize,
    ) -> Result<Value> {
        let command = serde_json::from_value(json!({"op":"rows","window":window,
            "revision":view["revision"],"start":start,"count":count}))
        .map_err(|e| e.to_string())?;
        Ok(model.run(command)?["rows"].take())
    }

    fn folders(model: &mut Sidebar, window: Id, view: &Value) -> Result<Value> {
        let command = serde_json::from_value(json!({"op":"folders","window":window,
            "revision":view["revision"]}))
        .map_err(|e| e.to_string())?;
        Ok(model.run(command)?["folders"].take())
    }

    #[test]
    fn a_large_collapsed_import_only_sends_folder_destinations_on_demand() {
        let path = std::env::temp_dir().join(format!("browsy-folders-{}.json", std::process::id()));
        let mut model = Sidebar::open(path).unwrap();
        let mut index = crate::library::ImportIndex::new(&mut model.library);
        let (root, _) = index.folder(0, "From Arc").unwrap();
        let (space, _) = index.folder(root, "Work").unwrap();
        for n in 0..4000 {
            let (folder, _) = index.folder(space, &format!("Project {n}")).unwrap();
            index
                .page(folder, "Saved", format!("https://test.invalid/{n}"))
                .unwrap();
        }
        let render = |window| Command::View {
            window,
            tabs: (1..=4)
                .map(|i| page(i, &format!("https://other.invalid/{i}")))
                .collect(),
            revision: 0,
        };
        let first = model.run(render(1)).unwrap();
        let other = model.run(render(2)).unwrap();
        for view in [&first, &other] {
            assert!(view.get("folders").is_none());
            assert!(view.to_string().len() < 2048);
            assert_eq!(view["saved_count"], 5);
        }
        assert!(folders(&mut model, 1, &other).is_err());
        assert!(folders(&mut model, 1, &json!({"revision":0})).is_err());
        let list = folders(&mut model, 1, &first).unwrap();
        assert_eq!(list.as_array().unwrap().len(), 4003);
        assert_eq!(list[0]["name"], "Code");
        assert_eq!(
            list[1],
            json!({"id":root,"parent":0,"depth":0,"name":"From Arc"})
        );
        assert_eq!(
            list[2],
            json!({"id":space,"parent":root,"depth":1,"name":"Work"})
        );
        assert_eq!(list[3]["name"], "Project 0");
        assert_eq!(list[4002]["name"], "Project 3999");
        assert_eq!(list[4002]["parent"], space);
        assert_eq!(list[4002]["depth"], 2);
    }

    #[test]
    fn a_tab_change_does_not_resend_the_saved_library() {
        let path = std::env::temp_dir().join(format!("browsy-update-{}.json", std::process::id()));
        let mut model = Sidebar::open(path.clone()).unwrap();
        let mut index = crate::library::ImportIndex::new(&mut model.library);
        for n in 0..1200 {
            index
                .page(0, "Saved", format!("https://test.invalid/{n}"))
                .unwrap();
        }
        let render = |model: &mut Sidebar, window: u64, revision: &Value, tabs: Value| {
            let command = serde_json::from_value(json!({"op":"view","window":window,
                "revision":revision,"tabs":tabs}))
            .unwrap();
            model.run(command).unwrap()
        };
        let first = render(&mut model, 1, &json!(0), json!([]));
        assert!(
            first.to_string().len() < 2048,
            "The first paint sent every saved page"
        );
        assert_eq!(first["saved_count"], 1204);
        let head = rows(&mut model, 1, &first, 0, 4).unwrap();
        let tail = rows(&mut model, 1, &first, 1200, 20).unwrap();
        assert_eq!(tail.as_array().unwrap().len(), 4);
        // Dropping after a folder must skip its whole subtree, even when
        // the following sibling lies outside this viewport.
        assert_eq!(
            head[0]["next"],
            rows(&mut model, 1, &first, 4, 1).unwrap()[0]["id"]
        );
        assert!(head[3]["next"].is_null());
        assert_eq!(
            rows(&mut model, 1, &first, usize::MAX, 20).unwrap(),
            json!([])
        );
        assert_eq!(rows(&mut model, 1, &first, 1200, usize::MAX).unwrap(), tail);
        let tabs =
            json!([{"name":"Selected","url":"https://test.invalid/1199","tab":99,"active":true}]);
        let next = render(&mut model, 1, &first["revision"], tabs.clone());
        assert!(
            next.to_string().len() < 2048,
            "A selection resent the full library"
        );
        assert!(next.get("folders").is_none());
        assert_eq!(next["selection"], 99);
        assert_eq!(next["selected_saved"], 1203);
        let active = rows(&mut model, 1, &next, 1203, 1).unwrap();
        assert_eq!(active[0]["tab"], 99);
        assert_eq!(active[0]["active"], true);
        let id = active[0]["id"].as_u64().unwrap();
        let binding = |window| Command::BoundTab { window, id };
        assert_eq!(model.run(binding(1)).unwrap()["tab"], 99);
        assert_eq!(next["tabs"], json!([]));
        assert!(rows(&mut model, 1, &first, 1203, 1).is_err());
        let other = render(&mut model, 2, &next["revision"], json!([]));
        assert_eq!(model.run(binding(2)).unwrap()["tab"], 0);
        assert!(other.get("folders").is_none());
        assert!(folders(&mut model, 1, &first).is_err());
        let destinations = folders(&mut model, 2, &other).unwrap();
        assert_eq!(rows(&mut model, 2, &other, 1200, 4).unwrap(), tail);
        assert!(rows(&mut model, 2, &next, 1203, 1).is_err());
        let closed = render(&mut model, 1, &next["revision"], json!([]));
        assert_eq!(model.run(binding(1)).unwrap()["tab"], 0);
        assert_eq!(closed["selection"], 0);
        assert!(closed["selected_saved"].is_null());
        assert_eq!(rows(&mut model, 1, &closed, 1200, 4).unwrap(), tail);
        let ordinary = render(
            &mut model,
            1,
            &closed["revision"],
            json!([{"name":"Other","url":"https://other.invalid","tab":10,"active":true}]),
        );
        assert_eq!(ordinary["revision"], closed["revision"]);
        let folder = head[0]["id"].as_u64().unwrap();
        model.run(Command::Toggle { id: folder }).unwrap();
        assert!(rows(&mut model, 1, &closed, 0, 4).is_err());
        assert!(folders(&mut model, 2, &other).is_err());
        let changed = render(&mut model, 1, &closed["revision"], json!([]));
        assert_eq!(changed["saved_count"], 1201);
        assert_eq!(
            rows(&mut model, 1, &changed, 0, 1).unwrap()[0]["collapsed"],
            true
        );
        assert!(rows(&mut model, 2, &other, 0, 4).is_err());
        let stale = render(&mut model, 1, &first["revision"], json!([]));
        assert!(stale.get("folders").is_none());
        assert_eq!(folders(&mut model, 1, &stale).unwrap(), destinations);
        assert_eq!(stale["saved_count"], changed["saved_count"]);
        model.run(Command::Forget { window: 1 }).unwrap();
        assert!(rows(&mut model, 1, &stale, 0, 1).is_err());
        assert!(folders(&mut model, 1, &stale).is_err());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn collapsed_shortcuts_preserve_the_painted_rows_until_expansion() {
        let path = std::env::temp_dir().join(format!("browsy-keys-{}.json", std::process::id()));
        let mut model = Sidebar::open(path.clone()).unwrap();
        let snapshot = |url: &str| vec![page(1, url), page(2, "https://mail.google.com/mail/u/1/")];
        let project = "https://github.com/example/repo";
        let view = |revision| Command::View {
            window: 4,
            tabs: snapshot(project),
            revision,
        };
        let before = model.run(view(0)).unwrap();
        let revision = before["revision"].as_u64().unwrap();
        let original = rows(&mut model, 4, &before, 1, 1).unwrap();
        let id = original[0]["id"].as_u64().unwrap();
        assert_eq!(original[0]["name"], "GitHub");
        assert_eq!(original[0]["tab"], 0);
        // With the sidebar closed we briefly visit the exact saved
        // address. Returning to the project must keep this new binding.
        let shortcuts = |url: &str| {
            serde_json::from_value(json!({
                "op":"shortcuts","window":4,"tabs":[
                    {"tab":1,"url":url,"active":true,"name":""},
                    {"tab":2,"url":"https://mail.google.com/mail/u/1/","active":false,"name":""}
                ]
            }))
            .unwrap()
        };
        let initial = model.run(shortcuts(project)).unwrap();
        assert_eq!(initial["tabs"], json!([{"tab":1,"url":project}]));
        for url in ["https://github.com/", project] {
            let keys = model.run(shortcuts(url)).unwrap();
            assert_eq!(keys.as_object().unwrap().len(), 2);
            assert_eq!(keys["favorites"][0]["tab"], 2);
            assert_eq!(keys["tabs"], json!([]));
            assert_eq!(
                model.run(Command::BoundTab { window: 4, id }).unwrap()["tab"],
                1
            );
            assert_eq!(rows(&mut model, 4, &before, 1, 1).unwrap(), original);
        }
        let expanded = model.run(view(revision)).unwrap();
        assert_ne!(expanded["revision"], revision);
        assert!(expanded.get("folders").is_none());
        assert_eq!(expanded["selected_saved"], 1);
        assert_eq!(rows(&mut model, 4, &expanded, 1, 1).unwrap()[0]["tab"], 1);
        model.run(Command::Forget { window: 4 }).unwrap();
        assert_eq!(
            model.run(Command::BoundTab { window: 4, id }).unwrap()["tab"],
            0
        );
        assert!(!path.exists());
    }

    #[test]
    fn collapsed_shortcuts_omit_folders_and_limit_the_reply_to_the_number_keys() {
        let path =
            std::env::temp_dir().join(format!("browsy-shortcuts-{}.json", std::process::id()));
        let mut model = Sidebar::open(path).unwrap();
        for n in 0..100 {
            model.library.add(0, &format!("Folder {n}"), None).unwrap();
            model
                .library
                .add(FAVORITES, "Pin", Some(&format!("https://test.invalid/{n}")))
                .unwrap();
        }
        let command = serde_json::from_value(json!({
            "op":"shortcuts","window":8,"tabs":[
                {"tab":5,"active":true,"url":"https://test.invalid/4","name":""}
            ]
        }))
        .unwrap();
        let result = model.run(command).unwrap();
        assert_eq!(result["favorites"].as_array().unwrap().len(), 9);
        assert_eq!(result["favorites"][8]["tab"], 5);
        assert_eq!(result["favorites"][8]["url"], "https://test.invalid/4");
        assert_eq!(result["tabs"], json!([]));
        assert!(result.to_string().len() < 1024);
        assert!(folders(&mut model, 8, &json!({"revision":0})).is_err());
        model.run(Command::Forget { window: 8 }).unwrap();
        assert!(!model.windows.contains_key(&8));
    }

    #[test]
    fn live_rows_follow_the_chromium_order_after_native_moves() {
        let library = Library::default();
        let mut window = Window::default();
        let mut tabs = [page(1, "https://one.test/"), page(2, "https://two.test/")];
        window.view(&library, &tabs);
        tabs.swap(0, 1);
        let moved = window.view(&library, &tabs);
        assert_eq!(moved.tabs.iter().map(|r| r.tab).collect::<Vec<_>>(), [2, 1]);
        assert!(moved.tabs[1].active);
        assert_eq!(window.view(&library, &tabs[0..1]).tabs[0].tab, 2);
    }

    #[test]
    fn saved_tab_bindings_are_separate_per_window() {
        let library = Library::default();
        let tabs = [
            page(1, "https://github.com/project"),
            page(2, "https://two.test/"),
        ];
        let mut one = Window::default();
        one.view(&library, &[page(1, "https://github.com/")]);
        assert_eq!(one.view(&library, &tabs).tabs[0].tab, 2);
        assert_eq!(Window::default().view(&library, &tabs).tabs[0].tab, 1);
        assert!(one.view(&library, &tabs[0..1]).tabs.is_empty());
    }
}
