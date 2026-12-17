//! Read Chromium bookmark stores or Netscape HTML exports from Chrome or Arc.
//! Neither path renders markup or loads icons and other URLs.
use crate::library::{
    Id, ImportIndex, ImportSummary, Library, MAX_DEPTH, MAX_EXPORT_BYTES, ROOT, Result,
};
use html5gum::{DefaultEmitter, Token, Tokenizer};
use serde::Deserialize;

pub(crate) const MAX_BOOKMARK_BYTES: usize = 16 * 1024 * 1024;
const INVALID_BOOKMARKS: &str =
    "Could not read Chrome’s bookmarks. Try importing an HTML export instead.";

#[derive(Deserialize)]
struct Bookmarks {
    roots: Roots,
}

// Ignore metadata and any unrecognized stores, including archived items.
#[derive(Deserialize)]
struct Roots {
    bookmark_bar: Option<Bookmark>,
    other: Option<Bookmark>,
    synced: Option<Bookmark>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Bookmark {
    Folder {
        #[serde(default)]
        name: String,
        children: Vec<Bookmark>,
    },
    Url {
        #[serde(default)]
        name: String,
        url: String,
    },
}

fn folder_label<'a>(name: &'a str, fallback: &'a str) -> &'a str {
    match name.trim() {
        "" => fallback,
        label => label,
    }
}

// serde_json bounds the input nesting. ImportIndex caps the saved tree's
// depth and size, keeping deeply nested pages in the last visible folder.
fn append<'a>(
    children: &'a [Bookmark],
    path: &mut Vec<&'a str>,
    output: &mut ImportIndex<'_>,
    root: Id,
) -> Result<()> {
    for child in children {
        match child {
            Bookmark::Url { name, url } => output.record(
                root,
                path.iter().copied(),
                name,
                crate::library::bookmark_url(url),
            )?,
            Bookmark::Folder { name, children } => {
                path.push(folder_label(name, "Untitled folder"));
                append(children, path, output, root)?;
                path.pop();
            }
        }
    }
    Ok(())
}

// Arc can retain a Chromium bookmark store in addition to its own sidebar.
pub(crate) fn append_bookmarks(
    output: &mut ImportIndex<'_>,
    root: Id,
    prefix: Option<&str>,
    source: &str,
) -> Result<()> {
    if source.len() > MAX_BOOKMARK_BYTES {
        return Err("This bookmarks file exceeds 16 MB. Try importing an HTML export.".into());
    }
    let Bookmarks { roots } = serde_json::from_str(source.trim_start_matches('\u{feff}'))
        .map_err(|_| INVALID_BOOKMARKS)?;
    let mut groups = Vec::new();
    for (node, fallback) in [
        (&roots.bookmark_bar, "Bookmarks bar"),
        (&roots.other, "Other bookmarks"),
        (&roots.synced, "Mobile bookmarks"),
    ] {
        let Some(node) = node else { continue };
        let Bookmark::Folder { name, children } = node else {
            return Err(INVALID_BOOKMARKS.into());
        };
        groups.push((folder_label(name, fallback), children));
    }
    if groups.is_empty() {
        return Err(INVALID_BOOKMARKS.into());
    }
    for (label, children) in groups {
        let mut path = prefix.into_iter().collect::<Vec<_>>();
        path.push(label);
        append(children, &mut path, output, root)?;
    }
    Ok(())
}

// A profile-specific HTML fallback must land in the same folder as
// a local read. General exports have no reliable profile identity.
fn destination(profile: Option<&str>) -> Result<String> {
    Ok(match profile {
        None | Some("Default") => "From Chrome".to_owned(),
        Some(name) => {
            if name.len() > 64
                || !name.strip_prefix("Profile ").is_some_and(|suffix| {
                    !suffix.is_empty() && suffix.bytes().all(|b| b.is_ascii_digit())
                })
            {
                return Err("Choose an available Chrome profile.".into());
            }
            format!("From Chrome · {name}")
        }
    })
}

// Chrome can split one profile's saved pages between Bookmarks and
// AccountBookmarks. Keep a single limit, duplicate index and preview.
pub fn merge_bookmarks(
    library: &mut Library,
    source: &str,
    account: Option<&str>,
    profile: Option<&str>,
) -> Result<ImportSummary> {
    if source.len().saturating_add(account.map_or(0, str::len)) > MAX_BOOKMARK_BYTES {
        return Err("Chrome bookmarks exceed 16 MB. Try importing an HTML export.".into());
    }
    let mut output = ImportIndex::new(library);
    let (root, _) = output.folder(ROOT, &destination(profile)?)?;
    append_bookmarks(&mut output, root, None, source)?;
    if let Some(data) = account {
        append_bookmarks(&mut output, root, None, data)?;
    }
    if output.summary.pages == 0 {
        return Err("No new web links found in Chrome’s bookmarks.".into());
    }
    Ok(output.summary)
}

const INVALID: &str = "Choose a complete bookmarks HTML file exported by your browser.";

// Chrome escapes markup in bookmark and folder titles. A new tag before
// the closing tag indicates a truncated or malformed entry.
fn title(tokens: &mut impl Iterator<Item = Token>, end: &[u8]) -> Result<String> {
    let mut text = String::new();
    for token in tokens {
        match token {
            Token::EndTag(tag) if tag.name == end => return Ok(text),
            Token::String(s) => text.push_str(&String::from_utf8_lossy(&s)),
            Token::Comment(_) | Token::Error(_) => {}
            _ => return Err(INVALID.into()),
        }
    }
    Err(INVALID.into())
}

pub fn merge(library: &mut Library, html: &str, profile: Option<&str>) -> Result<ImportSummary> {
    merge_html(library, html, &destination(profile)?, None)
}

pub(crate) fn merge_arc_bookmarks(library: &mut Library, html: &str) -> Result<ImportSummary> {
    merge_html(library, html, "From Arc", Some("Bookmarks"))
}

fn merge_html(
    library: &mut Library,
    html: &str,
    destination: &str,
    prefix: Option<&str>,
) -> Result<ImportSummary> {
    if html.len() > MAX_EXPORT_BYTES {
        return Err("Choose an export of up to 4 MB.".into());
    }
    let mut emitter = DefaultEmitter::default();
    // Treat script and style contents as raw text, including tag-like strings.
    emitter.naively_switch_states(true);
    let mut tokens = Tokenizer::new_with_emitter(html, emitter)
        .map(|token| token.expect("in-memory UTF-8 input is infallible"));
    let header = tokens.find(|token| matches!(token, Token::Doctype(_) | Token::StartTag(_)));
    if !matches!(header, Some(Token::Doctype(d)) if d.name == b"netscape-bookmark-file-1") {
        return Err(INVALID.into());
    }
    let mut imported = ImportIndex::new(library);
    let (root, _) = imported.folder(ROOT, destination)?;
    let mut depth = 0;
    let mut folders = Vec::new();
    let mut pending = String::new();
    let mut entry = false;
    while let Some(token) = tokens.next() {
        match token {
            Token::StartTag(tag) if tag.name == b"dl" => {
                // A folder's H3 precedes its child list. Only store the
                // levels Browsy can display, even for very deep exports.
                if depth > 0 && depth < MAX_DEPTH {
                    folders.push(std::mem::take(&mut pending));
                }
                depth += 1;
                entry = false;
            }
            Token::EndTag(tag) if tag.name == b"dl" && depth > 0 => {
                depth -= 1;
                if depth == 0 {
                    break;
                }
                if depth < MAX_DEPTH {
                    folders.pop();
                }
                pending.clear();
                entry = false;
            }
            Token::StartTag(tag) if tag.name == b"dt" && depth > 0 => {
                pending.clear();
                entry = true;
            }
            Token::StartTag(tag) if tag.name == b"h3" && entry => {
                pending = title(&mut tokens, b"h3")?.trim().to_owned();
                entry = false;
            }
            Token::StartTag(tag) if tag.name == b"a" && entry => {
                let label = title(&mut tokens, b"a")?;
                let href = tag
                    .attributes
                    .get(b"href".as_slice())
                    .and_then(|value| std::str::from_utf8(value).ok())
                    .unwrap_or_default();
                // Count Arc's Bookmarks group against the same depth limit
                // as folders from the export, including links at its root.
                let path = prefix.into_iter().chain(folders.iter().map(String::as_str));
                imported.link(root, path, &label, href)?;
                entry = false;
            }
            _ => {}
        }
    }
    if depth != 0 {
        return Err(INVALID.into());
    }
    if imported.summary.pages == 0 {
        return Err("No new web links found. Choose a bookmarks HTML file with links you haven’t already imported.".into());
    }
    Ok(imported.summary)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn local_bookmarks_keep_chrome_order_and_only_web_links() {
        let source = json!({"version":1,"roots":{
            "synced":{"type":"folder","children":[{"type":"url","name":"Mobile","url":"https://m.test"}]},
            "other":{"type":"folder","name":"Otros","children":[{"type":"url","name":"Copy","url":"https://a.test"}]},
            "bookmark_bar":{"type":"folder","name":"Bookmarks bar","children":[
                {"type":"url","name":"First","url":"https://A.test"},
                {"type":"folder","name":"Dev","children":[
                    {"type":"url","name":"Server","url":"http://localhost:3000"},
                    {"type":"url","url":"javascript:ignored"},
                    {"type":"url","url":"https://user:password@invalid.test"}
                ]},
                {"type":"url","name":"Duplicate","url":"https://a.test/"},
                {"type":"url","name":"Last","url":"https://end.test"}
            ]},
            "unrecognized":{"type":"folder","children":[{"type":"url","url":"https://ignored.test"}]}
        }}).to_string();
        let mut library = Library::default();
        assert_eq!(
            merge_bookmarks(&mut library, &source, None, None).unwrap(),
            ImportSummary {
                pages: 5,
                folders: 4,
                skipped: 3
            }
        );
        let rows = library.ordered();
        let root = rows
            .iter()
            .position(|(item, _)| item.name == "From Chrome")
            .unwrap();
        assert_eq!(
            rows[root..]
                .iter()
                .map(|(item, depth)| (item.name.as_str(), *depth))
                .collect::<Vec<_>>(),
            [
                ("From Chrome", 0),
                ("Bookmarks bar", 1),
                ("First", 2),
                ("Dev", 2),
                ("Server", 3),
                ("Last", 2),
                ("Otros", 1),
                ("Copy", 2),
                ("Mobile bookmarks", 1),
                ("Mobile", 2)
            ]
        );
        let before = library.clone();
        assert!(merge_bookmarks(&mut library, &source, None, None).is_err());
        assert_eq!(library, before);
    }

    #[test]
    fn local_bookmarks_bound_depth_and_reject_invalid_trees() {
        let tree = |depth| {
            let mut node = json!({"type":"url","url":"https://deep.test"});
            for _ in 0..depth {
                node = json!({"type":"folder","name":"Nested","children":[node]});
            }
            json!({"roots":{"bookmark_bar":node}}).to_string()
        };
        let mut library = Library::default();
        merge_bookmarks(&mut library, &tree(20), None, None).unwrap();
        assert_eq!(library.ordered().last().unwrap().1, MAX_DEPTH);
        let before = library.clone();
        for malformed in [
            "{".into(),
            r#"{"roots":{}}"#.into(),
            r#"{"roots":{"other":{"type":"folder","children":[{"type":"url"}]}}}"#.into(),
            tree(0),
            tree(100),
        ] {
            assert_eq!(
                merge_bookmarks(&mut library, &malformed, None, None).unwrap_err(),
                INVALID_BOOKMARKS
            );
            assert_eq!(library, before);
        }
        let oversized = tree(1) + &" ".repeat(MAX_BOOKMARK_BYTES);
        assert!(merge_bookmarks(&mut library, &oversized, None, None).is_err());
        assert_eq!(library, before);
    }

    #[test]
    fn a_profile_has_one_limit_and_one_index_across_both_files() {
        let store = |urls: &[&str]| {
            json!({"roots":{"other":{"type":"folder","children":
                urls.iter().map(|url| json!({"type":"url","url":url})).collect::<Vec<_>>()
            }}})
            .to_string()
        };
        let local = store(&["https://local.test/"]);
        let account = store(&["https://local.test", "https://extra.test/"]);
        let mut library = Library::default();
        let too_large = " ".repeat(MAX_BOOKMARK_BYTES - local.len() + 1);
        let before = library.clone();
        assert!(merge_bookmarks(&mut library, &local, Some(&too_large), None).is_err());
        assert_eq!(library, before);
        let summary = merge_bookmarks(&mut library, &local, Some(&account), None).unwrap();
        assert_eq!(
            summary,
            ImportSummary {
                pages: 2,
                folders: 1,
                skipped: 1
            }
        );
        let mut empty = Library::default();
        assert_eq!(
            merge_bookmarks(&mut empty, &store(&[]), Some(&account), None)
                .unwrap()
                .pages,
            2
        );
    }

    fn export(items: &str) -> String {
        format!(
            "\u{feff}<!DOCTYPE NETSCAPE-Bookmark-file-1>\r\n\
            <!-- This is an automatically generated file. -->\r\n\
            <META HTTP-EQUIV=\"Content-Type\" CONTENT=\"text/html; charset=UTF-8\">\r\n\
            <TITLE>Bookmarks</TITLE><H1>Bookmarks</H1>\r\n<DL><p>{items}</DL><p>"
        )
    }

    #[test]
    fn chrome_folders_order_entities_and_duplicates() {
        let mut library = Library::default();
        let html = export(
            r#"
            <DT><H3 ADD_DATE="1" PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
            <DL><p>
                <DT><A HREF="https://EXAMPLE.test" ICON="data:image/png;base64,Qg==">First</A>
                <DT><H3>Code &amp; Tools</H3>
                <DL><p>
                    <DT><A ADD_DATE="1" HREF="https://example.test/search?q=a&amp;b=2">Docs &lt;β&gt; &#x1f4d6;</A>
                    <DT><A href='https://example.test/'>Other folder</A>
                </DL><p>
                <DT><A HREF="https://example.test/">Duplicate</A>
                <DT><A HREF="http://localhost:3000/"></A>
            </DL><p>
            <dt><a href="https://root.test">Last</a>"#,
        );
        assert_eq!(
            merge(&mut library, &html, None).unwrap(),
            ImportSummary {
                pages: 5,
                folders: 2,
                skipped: 1
            }
        );
        let rows = library.ordered();
        let start = rows
            .iter()
            .position(|(item, _)| item.name == "From Chrome")
            .unwrap();
        assert_eq!(
            rows[start..]
                .iter()
                .map(|(item, d)| (item.name.as_str(), *d))
                .collect::<Vec<_>>(),
            [
                ("From Chrome", 0),
                ("Bookmarks bar", 1),
                ("First", 2),
                ("Code & Tools", 2),
                ("Docs <β> 📖", 3),
                ("Other folder", 3),
                ("http://localhost:3000/", 2),
                ("Last", 1)
            ]
        );
        assert_eq!(
            rows[start + 4].0.url.as_deref(),
            Some("https://example.test/search?q=a&b=2")
        );
        assert!(
            rows[start..]
                .iter()
                .all(|(item, _)| item.url.is_some() || item.collapsed)
        );
        let before = library.clone();
        assert!(merge(&mut library, &html, None).is_err());
        assert_eq!(library, before);
    }

    #[test]
    fn arc_html_reuses_local_bookmarks_without_touching_numbered_profiles() {
        let mut library = Library::default();
        let sidebar = r#"{"sidebar":{"containers":[{},{"items":[],"spaces":[]}]}}"#;
        let local = json!({"roots":{"other":{"type":"folder","children":[
            {"type":"url","name":"Original","url":"https://docs.test"}
        ]}}})
        .to_string();
        crate::arc_sidebar::merge(
            &mut library,
            sidebar,
            &[
                ("Default".into(), local.clone()),
                ("Profile 2".into(), local),
            ],
        )
        .unwrap();
        let html = export(
            r#"<DT><H3>Other bookmarks</H3><DL>
            <DT><A HREF="https://docs.test/">Copy</A>
            <DT><A HREF="https://more.test">Extra</A></DL>"#,
        );
        let summary = merge_arc_bookmarks(&mut library, &html).unwrap();
        assert_eq!((summary.pages, summary.folders, summary.skipped), (1, 0, 1));
        let extra = library
            .entries()
            .iter()
            .find(|i| i.name == "Extra")
            .unwrap();
        let other = library.get(extra.parent).unwrap();
        assert_eq!(library.get(other.parent).unwrap().name, "Bookmarks");
        assert_eq!(library.children(other.id).next().unwrap().name, "Original");
    }

    #[test]
    fn ignores_markup_unsafe_links_and_empty_folders() {
        let mut library = Library::default();
        let html = export(
            r#"
            <!-- <DT><A HREF="https://comment.test/">comment</A> -->
            <script>const x = '<DT><A HREF="https://ignored.test/">fake</A>';</script>
            <DT><H3>Skip</H3><DL><p>
                <DT><A HREF="javascript:alert(1)">script</A>
                <DT><A HREF="data:,hello">data</A>
                <DT><A HREF="chrome://settings">internal</A>
                <DT><A HREF="file:///etc/hosts">local</A>
                <DT><A HREF="https://test&#64;example.org/">embedded credentials</A>
                <DT><A>missing</A>
            </DL><p>
            <DT><A HREF="https://safe.test">Safe</A>"#,
        );
        assert_eq!(
            merge(&mut library, &html, None).unwrap(),
            ImportSummary {
                pages: 1,
                folders: 0,
                skipped: 6
            }
        );
        assert_eq!(library.ordered().last().unwrap().0.name, "Safe");
    }

    #[test]
    fn bounds_depth_and_restores_parent_after_deep_folders() {
        let mut library = Library::default();
        let html = export(&format!(
            "{}<DT><A href='https://deep.test'>Deep</A>{}<DT><A href='https://out.test'>Outside</A>",
            "<DT><H3>Folder</H3><DL><p>".repeat(100),
            "</DL><p>".repeat(100)
        ));
        let summary = merge(&mut library, &html, None).unwrap();
        assert_eq!(summary.folders, MAX_DEPTH - 1);
        let rows = library.ordered();
        assert_eq!(rows[rows.len() - 2].1, MAX_DEPTH);
        assert_eq!(rows.last().unwrap().1, 1);
        let summary = merge_arc_bookmarks(&mut library, &html).unwrap();
        assert_eq!(summary.folders, MAX_DEPTH - 1);
        assert_eq!(summary.pages, 2);
        let rows = library.ordered();
        assert_eq!(rows[rows.len() - 2].1, MAX_DEPTH);
        let (outside, depth) = rows.last().unwrap();
        assert_eq!(*depth, 2);
        assert_eq!(library.get(outside.parent).unwrap().name, "Bookmarks");
    }

    #[test]
    fn rejects_web_pages_truncated_entries_and_oversize_files() {
        for html in [
            "<!doctype html><dl><dt><a href='https://example.test'>A</a></dl>".into(),
            export("<DT><A HREF='https://example.test'>Missing close tag"),
            export(&" ".repeat(MAX_EXPORT_BYTES)),
        ] {
            assert!(merge(&mut Library::default(), &html, None).is_err());
            assert!(merge_arc_bookmarks(&mut Library::default(), &html).is_err());
        }
    }
}
