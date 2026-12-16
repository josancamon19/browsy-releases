//! Read only the tree referenced by Arc's current sidebar. Sync snapshots,
//! archives, referrers and account metadata are not sources of saved pages.

use crate::library::{Id, ImportIndex, ImportSummary, Library, MAX_DEPTH, ROOT, Result};
use serde::Deserialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

const MAX_SIDEBAR_BYTES: usize = 16 * 1024 * 1024;
const INVALID: &str =
    "This Arc sidebar is incomplete or uses an unexpected format. Try a Markdown export instead.";

#[derive(Deserialize)]
struct Snapshot {
    sidebar: Current,
}
#[derive(Deserialize)]
struct Current {
    containers: Vec<Value>,
}

// Swift dictionaries with non-string keys are encoded as alternating values.
// An odd number of entries indicates a truncated or different file format.
fn pairs(value: &Value) -> Result<std::slice::ChunksExact<'_, Value>> {
    let array = value.as_array().ok_or(INVALID)?;
    if array.len() % 2 != 0 {
        return Err(INVALID.into());
    }
    Ok(array.chunks_exact(2))
}

fn text(v: &Value) -> Option<&str> {
    v.as_str()
        .map(str::trim)
        .filter(|s| s.chars().any(|c| !c.is_control() && !c.is_whitespace()))
}

fn children(v: &Value) -> Result<&[Value]> {
    match v.get("childrenIds") {
        None => Ok(&[]),
        Some(ids) => ids
            .as_array()
            .map(Vec::as_slice)
            .ok_or_else(|| INVALID.into()),
    }
}

struct Tree<'a> {
    items: HashMap<&'a str, &'a Value>,
    seen: HashSet<&'a str>,
}

impl<'a> Tree<'a> {
    fn new(object: &'a Value) -> Result<Self> {
        let mut items = HashMap::new();
        for pair in pairs(&object["items"])? {
            let key = pair[0].as_str().ok_or(INVALID)?;
            let node = &pair[1];
            if key.is_empty()
                || node["id"].as_str() != Some(key)
                || items.insert(key, node).is_some()
            {
                return Err(INVALID.into());
            }
        }
        Ok(Self {
            items,
            seen: HashSet::new(),
        })
    }

    fn append<'p>(
        &mut self,
        id: &'a Value,
        mut path: Vec<&'p str>,
        output: &mut ImportIndex<'_>,
        root: Id,
    ) -> Result<()>
    where
        'a: 'p,
    {
        // Borrow the remaining siblings and restore their shared path on return.
        // A wide childrenIds list needs only one stack entry.
        let mut stack = vec![(std::slice::from_ref(id), path.len())];
        while let Some((pending, depth)) = stack.pop() {
            let (key, siblings) = pending.split_first().ok_or(INVALID)?;
            if !siblings.is_empty() {
                stack.push((siblings, depth));
            }
            path.truncate(depth);
            let id = key.as_str().ok_or(INVALID)?;
            let item = *self.items.get(id).ok_or(INVALID)?;
            if !self.seen.insert(id) {
                return Err(INVALID.into());
            }
            let data = &item["data"];
            if let Some(tab) = data.get("tab") {
                let label = text(&item["title"])
                    .or_else(|| text(&tab["savedTitle"]))
                    .unwrap_or("");
                output.link(
                    root,
                    path.iter().copied(),
                    label,
                    tab["savedURL"].as_str().unwrap_or(""),
                )?;
            } else if path.len() < MAX_DEPTH - 1 && data.get("itemContainer").is_none() {
                path.push(text(&item["title"]).unwrap_or("Untitled folder"));
            }
            let children = children(item)?;
            // Every child must refer to a distinct, unvisited item.
            if children.len() > self.items.len() - self.seen.len() {
                return Err(INVALID.into());
            }
            if !children.is_empty() {
                stack.push((children, path.len()));
            }
        }
        Ok(())
    }
}

pub fn merge(
    library: &mut Library,
    source: &str,
    bookmarks: &[(String, String)],
) -> Result<ImportSummary> {
    if source.len() > MAX_SIDEBAR_BYTES {
        return Err("This sidebar exceeds 16 MB. Try importing the Markdown export.".into());
    }
    let snapshot: Snapshot = serde_json::from_str(source).map_err(|_| INVALID)?;
    let containers = snapshot.sidebar.containers;
    if containers.is_empty() || containers.len() % 2 != 0 {
        return Err(INVALID.into());
    }
    let mut output = ImportIndex::new(library);
    let (root, _) = output.folder(ROOT, "From Arc")?;
    let mut favorites = 0;
    let mut spaces = 0;
    for pair in containers.chunks_exact(2) {
        let current = &pair[1];
        let mut tree = Tree::new(current)?;
        if let Some(roots) = current.get("topAppsContainerIDs") {
            for entry in pairs(roots)? {
                let key = entry[1].as_str().ok_or(INVALID)?;
                if children(tree.items.get(key).ok_or(INVALID)?)?.is_empty() {
                    continue;
                }
                favorites += 1;
                let label = if favorites == 1 {
                    "Favorites".to_owned()
                } else {
                    format!("Favorites {favorites}")
                };
                tree.append(&entry[1], vec![&label], &mut output, root)?;
            }
        }
        for space in pairs(&current["spaces"])? {
            let info = &space[1];
            spaces += 1;
            let unnamed = format!("Space {spaces}");
            let label = text(&info["title"]).unwrap_or(&unnamed);
            // Arc writes these roots as a Swift dictionary. Even its two
            // representations in one snapshot can enumerate in reverse
            // order. Keep the order of the actual children in each group.
            let roots = pairs(info.get("newContainerIDs").unwrap_or(&info["containerIDs"]))?;
            for (key, group) in [("pinned", "Pinned"), ("unpinned", "Open tabs")] {
                for entry in roots.clone() {
                    let kind = &entry[0];
                    if kind.get(key).is_some() || kind == key {
                        tree.append(&entry[1], vec![label, group], &mut output, root)?;
                    }
                }
            }
        }
    }
    let mut available = crate::chrome::MAX_BOOKMARK_BYTES;
    for (profile, data) in bookmarks {
        available = available.checked_sub(data.len()).ok_or(
            "Arc bookmarks exceed 16 MB. Turn off Include bookmarks to import just the sidebar.",
        )?;
        let label = if profile == "Default" {
            "Bookmarks".to_string()
        } else if profile
            .strip_prefix("Profile ")
            .is_some_and(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
        {
            format!("Bookmarks · {profile}")
        } else {
            return Err(INVALID.into());
        };
        crate::chrome::append_bookmarks(&mut output,root,Some(&label),data)
            .map_err(|_| "Could not import Arc’s bookmarks. Turn off Include bookmarks to import just the sidebar.")?;
    }
    if output.summary.pages == 0 {
        return Err("No new web links found in the Arc sidebar.".into());
    }
    Ok(output.summary)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample() -> serde_json::Value {
        let container = |id: &str, kids: Vec<&str>| {
            json!({
                "id":id, "data":{"itemContainer":{}}, "childrenIds":kids
            })
        };
        let tab = |id: &str, address: &str| {
            json!({
                "id":id, "data":{"tab":{"savedURL":address, "savedTitle":"Page"}}, "childrenIds":[]
            })
        };
        json!({
            "sidebarSyncState":{"items":["old",tab("old","https://old.test")]},
            "sidebar":{"containers":[{"global":{}},{
                "spaces":["space",{"id":"space","title":"Dev","newContainerIDs":[
                    {"pinned":{}},"pins",{"unpinned":{"_0":{"shared":{}}}},"other"
                ]}],
                "topAppsContainerIDs":[{"default":true},"top"],
                "items":[
                    "pins",container("pins",vec!["list","bad"]),
                    "list",{"id":"list","title":"Docs","data":{"list":{}},"childrenIds":["first","dup"]},
                    "first",{"id":"first","title":"Custom","data":{"tab":{"savedURL":"https://a.test/file?x=1&y=2","savedTitle":"Title"}}},
                    "dup",tab("dup","https://a.test/file?x=1&y=2"),
                    "other",container("other",vec!["open"]),
                    "open",tab("open","https://b.test"),
                    "top",container("top",vec!["pinned"]),
                    "pinned",tab("pinned","https://c.test"),
                    "bad",tab("bad","javascript:ignored"),
                    "gone",tab("gone","https://unreferenced.test")
                ]
            }]}
        })
    }

    #[test]
    fn keeps_visible_order_favorites_spaces_names_and_safe_pages() {
        let mut lib = Library::default();
        let source = sample().to_string();
        let r = merge(&mut lib, &source, &[]).unwrap();
        assert_eq!(
            r,
            ImportSummary {
                pages: 3,
                folders: 5,
                skipped: 2
            }
        );
        let tree = lib.ordered();
        let root = tree
            .iter()
            .position(|(item, _)| item.name == "From Arc")
            .unwrap();
        assert_eq!(
            tree[root..]
                .iter()
                .map(|(i, d)| (i.name.as_str(), *d))
                .collect::<Vec<_>>(),
            [
                ("From Arc", 0),
                ("Favorites", 1),
                ("Page", 2),
                ("Dev", 1),
                ("Pinned", 2),
                ("Docs", 3),
                ("Custom", 4),
                ("Open tabs", 2),
                ("Page", 3)
            ]
        );
        assert!(
            tree[root..]
                .iter()
                .filter(|(i, _)| i.url.is_none())
                .all(|(i, _)| i.collapsed)
        );
        let links = tree[root..]
            .iter()
            .filter_map(|(i, _)| i.url.as_deref())
            .collect::<Vec<_>>();
        assert_eq!(
            links,
            [
                "https://c.test/",
                "https://a.test/file?x=1&y=2",
                "https://b.test/"
            ]
        );
        let before = lib.clone();
        assert!(merge(&mut lib, &source, &[]).is_err());
        assert_eq!(lib, before);
    }

    #[test]
    fn links_after_a_nested_folder_keep_their_parent() {
        let mut source = sample();
        let pins = &mut source["sidebar"]["containers"][1]["items"][1];
        assert_eq!(pins["id"], "pins");
        pins["childrenIds"] = json!(["list", "gone", "bad"]);
        let mut library = Library::default();
        let summary = merge(&mut library, &source.to_string(), &[]).unwrap();
        assert_eq!(summary.pages, 4);
        let link = library
            .entries()
            .iter()
            .find(|entry| entry.url.as_deref() == Some("https://unreferenced.test/"))
            .unwrap();
        assert_eq!(library.get(link.parent).unwrap().name, "Pinned");
    }

    #[test]
    fn impossible_child_counts_are_rejected_before_visiting_children() {
        let mut source = sample();
        let current = &mut source["sidebar"]["containers"][1];
        let top = &mut current["items"][13];
        assert_eq!(top["id"], "top");
        top["childrenIds"] = json!(vec!["pinned"; 64]);
        let mut tree = Tree::new(current).unwrap();
        let mut library = Library::default();
        let mut output = ImportIndex::new(&mut library);
        let id = &current["topAppsContainerIDs"][1];
        assert!(tree.append(id, vec![], &mut output, ROOT).is_err());
        assert_eq!(output.summary.pages, 0);
    }

    #[test]
    fn pinned_tabs_precede_open_tabs_in_either_dictionary_format() {
        let mut expected = Library::default();
        merge(&mut expected, &sample().to_string(), &[]).unwrap();
        for (key, groups) in [
            (
                "containerIDs",
                json!(["unpinned", "other", "pinned", "pins"]),
            ),
            (
                "newContainerIDs",
                json!([{"unpinned":{"_0":{}}},"other",{"pinned":{}},"pins"]),
            ),
        ] {
            let mut source = sample();
            let space = &mut source["sidebar"]["containers"][1]["spaces"][1];
            space.as_object_mut().unwrap().remove("newContainerIDs");
            space[key] = groups;
            let mut imported = Library::default();
            merge(&mut imported, &source.to_string(), &[]).unwrap();
            assert_eq!(imported, expected, "Unstable order in {key}");
        }
    }

    #[test]
    fn profile_bookmarks_can_be_added_after_an_initial_sidebar_import() {
        let mut lib = Library::default();
        let source = sample().to_string();
        let bookmark =
            json!({"roots":{"other":{"type":"folder","name":"Other bookmarks","children":[
                {"type":"url","name":"Hidden","url":"https://hidden.test"},
                {"type":"url","name":"No internal pages","url":"arc://extensions"}
            ]}}})
            .to_string();
        let profiles = vec![
            ("Default".into(), bookmark.clone()),
            ("Profile 2".into(), bookmark.clone()),
        ];
        assert_eq!(merge(&mut lib, &source, &[]).unwrap().pages, 3);
        assert_eq!(
            merge(&mut lib, &source, &profiles).unwrap(),
            ImportSummary {
                pages: 2,
                folders: 4,
                skipped: 7
            }
        );
        let labels = lib
            .ordered()
            .iter()
            .map(|(i, _)| i.name.clone())
            .collect::<Vec<_>>();
        assert!(labels.ends_with(&[
            "Bookmarks".into(),
            "Other bookmarks".into(),
            "Hidden".into(),
            "Bookmarks · Profile 2".into(),
            "Other bookmarks".into(),
            "Hidden".into()
        ]));
        let before = lib.clone();
        assert!(merge(&mut lib, &source, &profiles).is_err());
        assert_eq!(lib, before);
    }

    #[test]
    fn preview_and_save_skip_urls_that_grow_too_long_when_encoded() {
        use crate::sidebar::{Command, Sidebar};

        let mut source = sample();
        let open = &mut source["sidebar"]["containers"][1]["items"][11];
        assert_eq!(open["id"], "open");
        open["data"]["tab"]["savedURL"] =
            json!(format!("https://example.test/{}", "é".repeat(3000)));
        let import = |preview| Command::ImportArcSidebar {
            json: source.to_string(),
            preview,
            bookmarks: vec![],
        };
        let path =
            std::env::temp_dir().join(format!("browsy-snapshot-url-{}.json", std::process::id()));
        let mut state = Sidebar::open(path.clone()).unwrap();
        let preview = state.run(import(true)).unwrap();
        assert!(!path.exists());
        assert_eq!(preview["pages"], 2);
        assert_eq!(preview["skipped"], 3);
        assert_eq!(state.run(import(false)).unwrap(), preview);
        drop(state);
        let saved = Library::load(&path).unwrap();
        std::fs::remove_file(path).unwrap();
        assert!(
            saved
                .entries()
                .iter()
                .any(|entry| entry.url.as_deref() == Some("https://a.test/file?x=1&y=2"))
        );
    }

    #[test]
    fn malformed_or_cyclic_data_does_not_reach_saved_state() {
        use crate::sidebar::{Command, Sidebar};
        let path =
            std::env::temp_dir().join(format!("browsy-snapshot-{}.json", std::process::id()));
        let mut state = Sidebar::open(path.clone()).unwrap();
        let import = |json: String, preview| Command::ImportArcSidebar {
            json,
            preview,
            bookmarks: vec![],
        };
        let ok = sample().to_string();
        for (profile, input) in [("Default", "{"), ("Guest Profile", "{}")] {
            assert!(
                state
                    .run(Command::ImportArcSidebar {
                        json: ok.clone(),
                        preview: false,
                        bookmarks: vec![(profile.into(), input.into())]
                    })
                    .is_err()
            );
            assert!(!path.exists());
        }
        let preview = state.run(import(ok.clone(), true)).unwrap();
        assert_eq!(preview["pages"], 3);
        assert!(!path.exists());
        let mut cycle = sample();
        cycle["sidebar"]["containers"][1]["items"][3]["childrenIds"] = json!(["list"]);
        let mut missing = sample();
        missing["sidebar"]["containers"][1]["items"][1]["childrenIds"] = json!(["missing"]);
        for bad in [
            cycle.to_string(),
            missing.to_string(),
            "{}".into(),
            "{".into(),
            " ".repeat(MAX_SIDEBAR_BYTES + 1),
        ] {
            assert!(state.run(import(bad, false)).is_err());
            assert!(!path.exists());
        }
        assert_eq!(state.run(import(ok.clone(), false)).unwrap(), preview);
        let saved = std::fs::read(&path).unwrap();
        let mut reopened = Sidebar::open(path.clone()).unwrap();
        assert!(reopened.run(import(ok, false)).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), saved);
        std::fs::remove_file(path).unwrap();
    }
}
