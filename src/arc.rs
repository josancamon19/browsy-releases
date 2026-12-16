//! Read the Markdown file produced by Arc → Settings → Advanced → Export Data.
//! Only HTTP(S) links are retained. HTML, code, images and metadata are inert.
use crate::library::{
    ImportIndex, ImportSummary as Summary, Library, MAX_EXPORT_BYTES, ROOT, Result,
};
use pulldown_cmark::{Event, Parser, Tag, TagEnd};

fn folder_name(s: &str) -> &str {
    s.trim()
        .trim_start_matches('📁')
        .trim()
        .trim_end_matches(':')
        .trim()
}

#[derive(Default)]
struct Bullet {
    name: String,
    has_page: bool,
}

pub fn merge(library: &mut Library, text: &str) -> Result<Summary> {
    if text.len() > MAX_EXPORT_BYTES {
        return Err("Choose an export smaller than 4 MB.".into());
    }
    let mut headings: Vec<(u8, String)> = vec![];
    let mut title = None;
    let mut list: Vec<Bullet> = vec![];
    let mut link: Option<(String, String)> = None;
    let mut ignored = 0;
    let mut imported = ImportIndex::new(library);
    let (root, _) = imported.folder(ROOT, "From Arc")?;
    for event in Parser::new(text.trim_start_matches('\u{feff}')) {
        match event {
            Event::Start(Tag::Image { .. } | Tag::CodeBlock(_)) => {
                ignored += 1;
                continue;
            }
            Event::End(TagEnd::Image | TagEnd::CodeBlock) => {
                ignored -= 1;
                continue;
            }
            _ if ignored > 0 => continue,
            Event::Start(Tag::Heading { level, .. }) => {
                let level = level as u8;
                headings.retain(|(prior, _)| *prior < level);
                title = Some((level, String::new()));
            }
            Event::End(TagEnd::Heading(_)) => {
                if let Some((level, name)) = title.take() {
                    let name = folder_name(&name);
                    if !name.is_empty() && !name.eq_ignore_ascii_case("Arc Data Export") {
                        headings.push((level, name.to_owned()));
                    }
                }
            }
            Event::Start(Tag::Item) => list.push(Bullet::default()),
            Event::End(TagEnd::Item) => {
                list.pop();
            }
            Event::Start(Tag::Link { dest_url, .. }) => {
                if let Some(item) = list.last_mut() {
                    item.has_page = true;
                }
                link = Some((dest_url.to_string(), String::new()));
            }
            Event::Text(s) | Event::Code(s) => {
                if let Some((_, label)) = &mut link {
                    label.push_str(&s);
                } else if let Some((_, label)) = &mut title {
                    label.push_str(&s);
                } else if let Some(bullet) = list.last_mut() {
                    bullet.name.push_str(&s);
                }
            }
            Event::End(TagEnd::Link) => {
                let Some((raw, label)) = link.take() else {
                    continue;
                };
                let parents = headings.iter().map(|(_, s)| s.as_str()).chain(
                    list.iter()
                        .take(list.len().saturating_sub(1))
                        .filter(|item| !item.has_page)
                        .map(|item| folder_name(&item.name)),
                );
                imported.link(root, parents, &label, &raw)?;
            }
            _ => {}
        }
    }
    if imported.summary.pages == 0 {
        return Err("No new web links found. Choose Arc’s Markdown export with links you haven’t already imported.".into());
    }
    Ok(imported.summary)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn headings_indented_folders_and_duplicate_imports() {
        let mut library = Library::default();
        let md = "\u{feff}# Arc Data Export\n## Work\n### Favorites\n- [Mail](https://mail.google.com/)\n- **📁 Dev:**\n  - [Docs](https://example.test/page_(2))\n  - [Docs again](https://example.test/page_(2))\n## Personal\n- [Bad](javascript:alert(1))\n- [Notes](https://example.org/notes)";
        assert_eq!(
            merge(&mut library, md).unwrap(),
            Summary {
                pages: 3,
                folders: 4,
                skipped: 2
            }
        );
        let items = library.ordered();
        let docs = items.iter().find(|(t, _)| t.name == "Docs").unwrap();
        assert_eq!(docs.1, 4);
        assert_eq!(library.get(docs.0.parent).unwrap().name, "Dev");
        let before = library.clone();
        assert!(merge(&mut library, md).is_err());
        assert_eq!(library, before);
    }
    #[test]
    fn bulk_import_keeps_order_and_reuses_normalized_folders() {
        let mut library = Library::default();
        let name = "A".repeat(179) + " trailing text";
        let mut md = format!("## {name}\n");
        for n in 0..2500 {
            md.push_str(&format!("- [Page {n}](https://example.test/{n})\n"));
        }
        let stats = merge(&mut library, &md).unwrap();
        assert_eq!((stats.pages, stats.folders), (2500, 1));
        let stats = merge(
            &mut library,
            &format!(
                "## {name}\n- [Old](https://example.test/9)\n- [Last](https://example.test/last)"
            ),
        )
        .unwrap();
        assert_eq!((stats.pages, stats.folders, stats.skipped), (1, 0, 1));
        assert_eq!(library.ordered().last().unwrap().0.name, "Last");
    }

    #[test]
    fn images_local_files_and_code_are_ignored() {
        let mut library = Library::default();
        let md = "![logo](https://image.test)\n\n    [hidden](https://hidden.test)\n\n[local](file:///tmp/page.html)\n\n<https://example.test/>";
        let stats = merge(&mut library, md).unwrap();
        assert_eq!(stats.pages, 1);
        assert_eq!(stats.skipped, 1);
    }
}
