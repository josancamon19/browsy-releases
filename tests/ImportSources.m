// File-level checks. This program has no AppKit, engine, model or real profile.
#if !defined(BROWSY_ARC_FIXTURE) || !defined(BROWSY_BACKGROUND)
#error Compile only with synthetic local sources
#endif
#import "Import.h"
#import "ImportRoot.h"
#include <sys/stat.h>
#include <unistd.h>

static NSURL *fixture;
static NSUInteger arcLookups;
static NSURL *path(NSString *part) {
    return [fixture URLByAppendingPathComponent:part];
}
NSURL *BrowsyLocalSource(BOOL chrome) {
    if (!chrome) arcLookups++;
    return path(chrome?@"Chrome":@"Arc/StorableSidebar.json");
}

static void put(NSString *relative, NSString *text) {
    NSURL *file=path(relative);
    NSCAssert([NSFileManager.defaultManager createDirectoryAtURL:file.URLByDeletingLastPathComponent
        withIntermediateDirectories:YES attributes:nil error:nil],@"Could not make fixture directory");
    NSCAssert([text writeToURL:file atomically:YES encoding:NSUTF8StringEncoding error:nil],@"Could not make fixture");
}

static NSDictionary *review(BrowsyImportSources *sources, NSString *profile, BOOL include) {
    NSString *error=nil;
    NSDictionary *result=[sources previewRequestForChromeProfile:profile includeArcBookmarks:include error:&error];
    NSCAssert(result ? [result[@"preview"] isEqual:@YES] && !error : error.length>0,@"Missing preview or recovery");
    return result;
}

static NSDictionary *reviewBackup(BrowsyImportSources *sources, NSString *name) {
    NSString *error=@"previous";
    NSDictionary *result=[sources previewRequestForArcBackup:name error:&error];
    NSCAssert(result ? !error && result.count==3 && [result[@"preview"] isEqual:@YES] &&
        [result[@"op"] isEqual:@"import_arc_sidebar"] && [result[@"json"] length] :
        error.length && ![error isEqual:@"previous"],@"Expected only a sidebar preview or a recovery message");
    return result;
}

static NSString *arcPath(NSString *name) {
    return [@"Arc" stringByAppendingPathComponent:name];
}

static void checkBackups(void) {
    NSString *newest=@"StorableSidebar.2026-01-02-03-04-05-006.JSON";
    NSString *older=@"StorableSidebar.2026-01-02-03-04-05-005.json";
    NSString *leap=@"StorableSidebar.2024-02-29-23-59-59-999.json";
    NSString *unreadable=@"StorableSidebar.2023-12-31-23-59-59-999.json";
    put(arcPath(newest),@"newest");
    put(arcPath(leap),@"leap");
    put(arcPath(older),@"older");
    put(arcPath(unreadable),@"unreadable");
    NSCAssert(!chmod(path(arcPath(unreadable)).fileSystemRepresentation,0),@"Could not protect fixture");
    put(@"Arc/User Data/Default/EncryptedBookmarks2",@"unrelated");
    put(@"Arc/StorableSidebar.2026-01-02-03-04-05-007.json/entry",@"directory");
    put(@"Arc/StorableSidebar.2025-02-29-03-04-05-007.json",@"not a leap year");
    put(@"Arc/StorableSidebar.2026-01-02-24-04-05-007.json",@"invalid hour");
    put(@"Arc/StorableSidebar.2026-01-02-03-04-05-07.json",@"short milliseconds");
    put(@"Arc/StorableSidebar.2026-01-02-03-04-05-007.json.old",@"suffix");
    put(@"Arc/StorableSidebar.2026-01-02-03-04-05-007.txt",@"extension");
    put(@"Arc/StorableSidebar.2026-01-02-03-04-05-012.JsOn",@"noncanonical extension");
    put(@"Arc/storablesidebar.2026-01-02-03-04-05-010.json",@"wrong prefix");
    NSCAssert(!symlink(newest.fileSystemRepresentation,
        path(@"Arc/StorableSidebar.2026-01-02-03-04-05-008.json").fileSystemRepresentation),@"Cannot link backup");
    NSCAssert(!mkfifo(path(@"Arc/StorableSidebar.2026-01-02-03-04-05-009.json").fileSystemRepresentation,0600),@"Cannot make FIFO");
    NSUInteger before=arcLookups;
    BrowsyImportSources *chrome=[BrowsyImportSources discoverSources:BrowsyImportChromeBookmarks];
    NSCAssert(before==arcLookups && !chrome.arcBackups.count && !reviewBackup(chrome,newest),@"Chrome discovery inspected Arc");

    BrowsyImportSources *sources=BrowsyImportSources.discover;
    NSArray *expected=@[newest,older,leap,unreadable];
    NSCAssert(!sources.hasArc && !sources.arcBookmarksEncrypted && [sources.arcBackups isEqual:expected],
        @"Expected only dated regular backups in descending order, got %@",sources.arcBackups);
    NSDictionary *snapshot=reviewBackup(sources,newest);
    NSCAssert([snapshot[@"json"] isEqual:@"newest"] && [reviewBackup(sources,older)[@"json"] isEqual:@"older"],
        @"Wrong selected backup");
    NSCAssert(!chmod(path(arcPath(unreadable)).fileSystemRepresentation,0600),@"Could not unlock fixture");
    put(@"Arc/StorableSidebar.json",@"current");
    NSString *added=@"StorableSidebar.2026-01-02-03-04-05-011.json";
    put(arcPath(added),@"added");
    NSCAssert(!review(sources,nil,NO) && !reviewBackup(sources,added) && !reviewBackup(sources,@"StorableSidebar.json") &&
        !reviewBackup(sources,[@"../Arc/" stringByAppendingString:newest]) && !reviewBackup(sources,newest.lowercaseString),
        @"Accepted a name outside the original catalog");
    sources=[BrowsyImportSources discoverSources:BrowsyImportArcSidebar];
    NSCAssert(sources.hasArc && [sources.arcBackups.firstObject isEqual:added] &&
        [review(sources,nil,NO)[@"json"] isEqual:@"current"] && !sources.arcBookmarksEncrypted,@"Missing current or backup");

    put(arcPath(newest),@"edited");
    NSCAssert(!reviewBackup(sources,newest) && [snapshot[@"json"] isEqual:@"newest"],@"Replaced backup changed a review");
    NSCAssert(!truncate(path(arcPath(older)).fileSystemRepresentation,2) && !reviewBackup(sources,older),@"Changed backup");
    NSURL *removed=path(arcPath(leap));
    NSCAssert(!unlink(removed.fileSystemRepresentation) && !reviewBackup(sources,leap),@"Vanished backup fell back to current");
    NSCAssert(!symlink("StorableSidebar.json",removed.fileSystemRepresentation) && !reviewBackup(sources,leap),
        @"Followed a replacement symlink");
    NSCAssert(!truncate(path(arcPath(unreadable)).fileSystemRepresentation,16*1024*1024+1) &&
        !reviewBackup(BrowsyImportSources.discover,unreadable),@"Oversized sidebar backup");

    NSURL *arc=path(@"Arc");
    NSCAssert(!rename(arc.fileSystemRepresentation,path(@"saved").fileSystemRepresentation) &&
        !symlink("saved",arc.fileSystemRepresentation) && !reviewBackup(sources,added) &&
        !BrowsyImportSources.discover.arcBackups.count,@"Followed a linked Arc directory");
    NSCAssert(!unlink(arc.fileSystemRepresentation) && !mkdir(arc.fileSystemRepresentation,0700) &&
        !rename(path([@"saved" stringByAppendingPathComponent:added]).fileSystemRepresentation,path(arcPath(added)).fileSystemRepresentation) &&
        !reviewBackup(sources,added) && reviewBackup(BrowsyImportSources.discover,added),@"Replaced Arc directory");

    // Do not present an arbitrary directory prefix as the newest backups.
    put(@"Arc/StorableSidebar.json",@"still current");
    for (int i=0;i<256;i++) {
        NSString *name=[NSString stringWithFormat:@"Arc/StorableSidebar.2025-01-01-00-00-00-%03d.json",i];
        NSCAssert(!link(path(arcPath(added)).fileSystemRepresentation,path(name).fileSystemRepresentation),@"Cannot populate catalog");
    }
    sources=BrowsyImportSources.discover;
    NSCAssert(!sources.arcBackups.count && [review(sources,nil,NO)[@"json"] isEqual:@"still current"],
        @"An excessive backup catalog was truncated or hid the current sidebar");
}

static void check(void) {
    BrowsyImportSources *empty=BrowsyImportSources.discover;
    NSCAssert(!empty.hasArc && !empty.chromeProfiles.count && !empty.hasArcBookmarks,@"Unexpected source");

    // Only file metadata is captured by discovery. Change the data before
    // the first review, then replace one store before trying a second.
    put(@"Chrome/Default/Bookmarks",@"before");
    put(@"Chrome/Default/AccountBookmarks",@"account");
    put(@"Chrome/Profile 2/AccountBookmarks",@"single");
    put(@"Chrome/Profile 20/EncryptedBookmarks2",@"not a source");
    put(@"Chrome/Profile 10/Bookmarks",@"never read a partial store");
    put(@"Chrome/Profile 10/EncryptedAccountBookmarks2",@"not a source");
    put(@"Chrome/Profile 2 Backup/Bookmarks",@"irrelevant");
    put(@"Chrome/Profile 30/History",@"no bookmarks");
    put(@"Chrome/Profile 30/Login Data",@"no bookmarks");
    put(@"Chrome/Guest Profile/Bookmarks",@"unrelated");
    NSCAssert(!symlink("Default",path(@"Chrome/Profile 3").fileSystemRepresentation),@"Could not link profile");
    NSCAssert(!symlink("../Default/Bookmarks",path(@"Chrome/Profile 30/Bookmarks").fileSystemRepresentation),@"Could not link file");

    BrowsyImportSources *sources=BrowsyImportSources.discover;
    NSArray *expected=@[@"Default",@"Profile 2",@"Profile 10",@"Profile 20"];
    NSCAssert([sources.chromeProfiles isEqual:expected],@"Expected only eligible Chrome profiles");
    put(@"Chrome/Default/Bookmarks",@"after");
    NSDictionary *both=review(sources,@"Default",YES);
    NSCAssert([both[@"profile"] isEqual:@"Default"] && [both[@"json"] isEqual:@"after"] && [both[@"account"] isEqual:@"account"],@"Missing snapshot");
    NSDictionary *one=review(sources,@"Profile 2",NO);
    NSCAssert([one[@"profile"] isEqual:@"Profile 2"] && [one[@"json"] isEqual:@"single"] && !one[@"account"],@"Single store is incomplete");
    NSCAssert(!review(sources,@"../Chrome/Default",NO) && !review(sources,@"Profile 3",NO),@"Unexpected profile");
    for (NSString *name in @[@"Profile 10",@"Profile 20"]) {
        NSString *reason=nil;
        NSCAssert([sources needsExportForChromeProfile:name] &&
            ![sources previewRequestForChromeProfile:name includeArcBookmarks:NO error:&reason] &&
            [reason containsString:@"HTML"],@"Expected export instructions for an encrypted profile");
    }

    NSURL *second=path(@"Chrome/Default/AccountBookmarks");
    NSCAssert(!unlink(second.fileSystemRepresentation) && !review(sources,@"Default",NO),@"Silently lost a store");
    NSCAssert(!symlink("Bookmarks",second.fileSystemRepresentation) && !review(sources,@"Default",NO),@"Followed a replacement link");
    NSCAssert(!unlink(second.fileSystemRepresentation),@"Cannot remove the generated link");
    put(@"Chrome/Default/AccountBookmarks",@"changed");
    NSCAssert([both[@"account"] isEqual:@"account"],@"A reviewed snapshot changed");
    // A sparse second file fits on its own but exceeds the remaining budget.
    NSCAssert(!truncate(second.fileSystemRepresentation,16*1024*1024) &&
        !review(sources,@"Default",NO),@"Missing aggregate bookmark size cap");

    put(@"Arc/StorableSidebar.json",@"current");
    put(@"Arc/User Data/Default/Bookmarks",@"local");
    put(@"Arc/User Data/Default/AccountBookmarks",@"other");
    put(@"Arc/User Data/Profile 2/Bookmarks",@"separate");
    sources=BrowsyImportSources.discover;
    NSCAssert(sources.hasArc && sources.hasArcBookmarks && !sources.arcBookmarksUnavailable &&
        !sources.arcBookmarksEncrypted,@"Missed Arc");
    NSArray *stores=@[@[@"Default",@"local"],@[@"Default",@"other"],@[@"Profile 2",@"separate"]];
    NSCAssert([review(sources,nil,YES)[@"bookmarks"] isEqual:stores] &&
        !review(sources,nil,NO)[@"bookmarks"],@"Wrong Arc selection");
    put(@"Arc/User Data/Profile 3/Bookmarks",@"new");
    NSCAssert(!review(sources,nil,YES) && review(sources,nil,NO) &&
        [review(BrowsyImportSources.discover,nil,YES)[@"bookmarks"] count]==4,@"New Arc profile silently omitted");
    NSCAssert(!unlink(path(@"Arc/User Data/Profile 3/Bookmarks").fileSystemRepresentation),@"Could not remove test file");
    NSURL *blocked=path(@"Arc/User Data/Profile 2");
    if (geteuid()!=0) {
        NSCAssert(!chmod(blocked.fileSystemRepresentation,0),@"Could not close the test directory");
        BrowsyImportSources *limited=BrowsyImportSources.discover;
        NSCAssert(!chmod(blocked.fileSystemRepresentation,0700),@"Could not reopen the test directory");
        NSCAssert(limited.arcBookmarksUnavailable && !limited.arcBookmarksEncrypted && !review(limited,nil,YES) &&
            [review(limited,nil,NO)[@"json"] isEqual:@"current"],@"Unreadable Arc profile was silently omitted");
    }
    put(@"Arc/User Data/Profile 2/EncryptedBookmarks2",@"not a source");
    NSCAssert(!review(sources,nil,YES),@"Arc accepted a partial profile after discovery");
    sources=BrowsyImportSources.discover;
    NSCAssert(sources.arcBookmarksUnavailable && sources.arcBookmarksEncrypted && !sources.hasArcBookmarks && !review(sources,nil,YES) &&
        [review(sources,nil,NO)[@"json"] isEqual:@"current"],@"Encrypted Arc stores should leave the sidebar usable");
    BrowsyImportSources *sidebar=[BrowsyImportSources discoverSources:BrowsyImportArcSidebar];
    NSCAssert(sidebar.hasArc && !sidebar.hasArcBookmarks && !sidebar.arcBookmarksUnavailable &&
        !sidebar.arcBookmarksEncrypted,@"Sidebar-only discovery looked at Arc bookmark profiles");
    NSCAssert(!unlink(path(@"Arc/User Data/Profile 2/EncryptedBookmarks2").fileSystemRepresentation),@"Cannot remove marker");
    put(@"Arc/User Data/Default/EncryptedAccountBookmarks2",@"protected account");
    sources=BrowsyImportSources.discover;
    NSString *recovery=nil;
    NSCAssert(sources.arcBookmarksEncrypted && sources.arcBookmarksUnavailable && !sources.hasArcBookmarks &&
        ![sources previewRequestForChromeProfile:nil includeArcBookmarks:YES error:&recovery] &&
        [recovery containsString:@"HTML"] && !review(sources,nil,NO)[@"bookmarks"],@"Mixed encrypted account bookmarks");

    NSUInteger before=arcLookups;
    put(@"Arc/backup.JSON",@"chosen");
    NSDictionary *backup=[BrowsyImportSources previewRequestForExport:path(@"Arc/backup.JSON") chrome:NO error:nil];
    NSCAssert([backup[@"json"] isEqual:@"chosen"] && !backup[@"bookmarks"],@"Read neighboring profiles");
    for (NSString *name in @[@"Arc/export.html",@"Arc/export.HTM"]) {
        put(name,@"chosen");
        NSDictionary *html=[BrowsyImportSources previewRequestForExport:path(name) chrome:NO error:nil];
        NSDictionary *expected=@{@"op":@"import_arc_bookmarks",@"html":@"chosen",@"preview":@YES};
        NSCAssert([html isEqual:expected],@"Arc HTML must preview only the selected bookmarks");
        NSCAssert([[BrowsyImportSources previewRequestForExport:path(name) chrome:YES error:nil][@"op"] isEqual:@"import_chrome"],
            @"Chrome HTML changed");
        NSCAssert(!truncate(path(name).fileSystemRepresentation,4*1024*1024+1) &&
            ![BrowsyImportSources previewRequestForExport:path(name) chrome:NO error:nil],@"Oversized Arc HTML");
    }
    put(@"Arc/export.md",@"pins");
    NSCAssert([[BrowsyImportSources previewRequestForExport:path(@"Arc/export.md") chrome:NO error:nil][@"markdown"] isEqual:@"pins"],
        @"Arc Markdown changed");
    NSCAssert(![BrowsyImportSources previewRequestForExport:[NSURL URLWithString:@"https://example.invalid"]
        chrome:YES error:nil],@"Non-file export");
    NSCAssert(![BrowsyImportSources previewRequestForExport:second chrome:YES error:nil],@"Oversized HTML");
    NSCAssert(before==arcLookups,@"An explicit export looked for a neighboring Arc profile");

    NSURL *root=fixture;
    NSURL *alias=path(@"alias");
    NSCAssert(!symlink(".",alias.fileSystemRepresentation),@"Could not link a parent directory");
    fixture=alias;
    BrowsyImportSources *linked=BrowsyImportSources.discover;
    fixture=root;
    NSCAssert(!linked.hasArc && !linked.chromeProfiles.count,@"Followed a linked parent directory");
}

int main(void) {
    @autoreleasepool {
        NSString *name=[@"browsy-import-test." stringByAppendingString:NSUUID.UUID.UUIDString];
        fixture=[NSURL fileURLWithPath:[NSTemporaryDirectory() stringByAppendingPathComponent:name] isDirectory:YES];
        if (mkdir(fixture.fileSystemRepresentation,0700)) return 2;
        fixture=fixtureRoot(fixture);
        NSURL *root=fixture;
        @try {
            check();
            fixture=path(@"backup-only");
            checkBackups();
        }
        @finally { [NSFileManager.defaultManager removeItemAtURL:root error:nil]; }
        puts("✓ Sidebar backups, HTML, local and account bookmarks, encryption, changed files, links and size limits");
    }
}
