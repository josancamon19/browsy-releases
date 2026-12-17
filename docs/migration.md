# Move from Arc or Chrome to Browsy

**Moving from Arc?** [Arc says its Mac app stops working on December 22, 2026](https://resources.arc.net/hc/en-us/articles/44412972248471-Arc-Sunset-Key-Dates-and-What-to-Expect). Save an extra copy while you can. In Arc, choose [**Arc → Settings → Advanced → Export Data**](https://resources.arc.net/hc/en-us/articles/25583851606039-How-Do-I-Export-My-Data-from-Arc) and keep `Arc Data Export.md`. Export passwords separately if you need them.

If you created Easels, [save them as web pages](https://resources.arc.net/hc/en-us/articles/25583851606039-How-Do-I-Export-My-Data-from-Arc) in Arc for Mac 1.171.0 or later. Choose **Window → View Library → Easels → Export All Easels**, unzip the archive and open `index.html` in Browsy. Arc has no export for Boosts.

## 1. Choose a source

Open [Browsy](https://getbrowsy.web.app/) from Applications. The first window offers to bring over saved pages it finds on your Mac. If you’ve upgraded, opened a link or skipped setup, press **⌃⌘I** (Control–Command–I) or choose **Browsy → Import Browser Data…**.

![Welcome to Browsy showing an Arc sidebar, optional bookmarks, and Google Chrome](migration/welcome.png)

- **Arc** — Choose **Review…** beside Arc for spaces, favorites, folders and tabs. If you see a list of backups, start with **Current sidebar** when available. To skip separate bookmarks, clear **Include bookmarks from all profiles** if it appears.
- **Chrome** — To save open tabs, [press **⇧⌘D** in each Chrome window](https://support.google.com/chrome/answer/157179?co=GENIE.Platform%3DDesktop&hl=en) first. In Browsy, refresh the list, select a profile if several appear and choose **Review…**. You can match a numbered profile to the end of **Profile Path** at `chrome://version` in Chrome.
- **From a file** — Under **Choose File…**, pick **Arc sidebar, Markdown or HTML…** for Arc exports or **Chrome bookmarks HTML…** for Chrome. This Chrome option always imports into **From Chrome**. To keep a numbered profile’s folder name, use that profile’s **Use HTML…** button when available.

## 2. Check the preview

Read the destination and page count. **Import** saves the reviewed pages. **Back** lets you switch sources. **Cancel** discards the preview. The original files stay untouched.

If a page is missing, go back and look for an earlier date in the Arc sidebar menu. A dated backup contains just that sidebar. If only backups remain, Browsy lists the latest one first.

![Preview of an earlier Arc sidebar with its date, destination and one page](migration/backup-review.png)

### If bookmarks are encrypted

![Arc can still import the sidebar. Chrome Profile 2 offers Use HTML](migration/protected-arc.png)

- For Arc, review the sidebar first. If Browsy detects encrypted profile bookmarks, it leaves all separate profile bookmarks out. If a profile changes or a read fails during review, choose **Back** and retry, or clear **Include bookmarks from all profiles** to review just the sidebar. You can add bookmark HTML later with **Choose File… → Arc sidebar, Markdown or HTML…**.
- For Chrome, [export bookmarks as HTML](https://support.google.com/chrome/answer/96816?hl=en) from the correct profile. Choose **Use HTML…** beside that profile in Browsy to keep the folder name, such as **From Chrome · Profile 2**.

### If you see “The sidebar is full”

The sidebar holds 10,000 entries, including saved pages, folders and pins. An import that would go over the limit stops before saving anything from that batch. Your earlier imports are still there.

Choose **Back**. For Arc, clear **Include bookmarks from all profiles** if available to bring over the sidebar on its own. For either browser, you can also keep the original export, make a smaller copy with just the folders you need and select the copy under **Choose File…**. HTML and Markdown files can be up to 4 MiB each.

## 3. Choose what happens next

![A completed Chrome import showing the sidebar, history and login choices](migration/success.png)

- **Show in Sidebar** closes the panel and reveals your folder. Open one page to check it. The rest stay closed until you select them.
- **Import More…** lets you bring over another browser or profile. To return later, press **⌃⌘I**. Repeating an import skips links already in the same folder. If all the links are duplicates, you may see **No pages added**.
- **See How** opens the password and cookie instructions. After a Chrome import, **Browsing history → Choose…** opens the history importer.

## Optional imports

You can also start from **File → Import Passwords and Cookies…** at any time.

- **Chrome history** — Select **Chrome → Open history importer**. Choose your Chrome profile if listed, and select only **Browsing history**.
- **Passwords** — Choose **Arc** or **Chrome** for CSV export instructions, or [export a CSV from Apple Passwords](https://support.apple.com/guide/passwords/mchl35b12625/mac). In Browsy choose **Open password manager → Import passwords → Select file**. Select the saved account on a matching login page to fill it. This is a one-time copy. Browsy does not sync with iCloud Passwords.
- **Cookies** — Close the sites you want to move. Select **Choose cookie file…**, open your own JSON or Netscape `cookies.txt` export, select the sites and click **Import selected**. Matching cookies are replaced. Reopen the sites. Some may still ask you to sign in.

[Password exports are readable by anyone with the file](https://support.apple.com/guide/passwords/mchl35b12625/mac). Keep login and cookie files private, confirm the transfer and delete those exports. Never send them to support.

Browsy imports web links. Live page state, Arc history, extensions, passkeys, payment cards and verification codes stay behind. The screenshots show generated examples from Browsy 0.1.13.
