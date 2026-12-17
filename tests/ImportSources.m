// File-level checks. This program has no AppKit, engine, model or real profile.
#if !defined(BROWSY_ARC_FIXTURE) || !defined(BROWSY_BACKGROUND)
#error Compile only with synthetic local sources
#endif
#import "Import.h"
#import "ImportRoot.h"
#include <sys/stat.h>
#include <unistd.h>

static NSURL *fixture;
static NSURL *path(NSString *part) {
    return [fixture URLByAppendingPathComponent:part];
}
NSURL *BrowsyLocalSource(BOOL chrome) {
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
    NSCAssert(sources.hasArc && sources.hasArcBookmarks && !sources.arcBookmarksUnavailable,@"Missed Arc");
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
        NSCAssert(limited.arcBookmarksUnavailable && !review(limited,nil,YES) &&
            [review(limited,nil,NO)[@"json"] isEqual:@"current"],@"Unreadable Arc profile was silently omitted");
    }
    put(@"Arc/User Data/Profile 2/EncryptedBookmarks2",@"not a source");
    NSCAssert(!review(sources,nil,YES),@"Arc accepted a partial profile after discovery");
    sources=BrowsyImportSources.discover;
    NSCAssert(sources.arcBookmarksUnavailable && !sources.hasArcBookmarks && !review(sources,nil,YES) &&
        [review(sources,nil,NO)[@"json"] isEqual:@"current"],@"Encrypted Arc stores should leave the sidebar usable");

    put(@"Arc/backup.JSON",@"chosen");
    NSDictionary *backup=[BrowsyImportSources previewRequestForExport:path(@"Arc/backup.JSON") chrome:NO error:nil];
    NSCAssert([backup[@"json"] isEqual:@"chosen"] && !backup[@"bookmarks"],@"Read neighboring profiles");
    NSCAssert(![BrowsyImportSources previewRequestForExport:[NSURL URLWithString:@"https://example.invalid"]
        chrome:YES error:nil],@"Non-file export");
    NSCAssert(![BrowsyImportSources previewRequestForExport:second chrome:YES error:nil],@"Oversized HTML");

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
        @try { check(); }
        @finally { [NSFileManager.defaultManager removeItemAtURL:fixture error:nil]; }
        puts("✓ Local and account bookmarks, encryption, changed files, symlinks, permissions and size limits");
    }
}
