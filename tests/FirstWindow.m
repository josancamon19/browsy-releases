// On the disposable upgrade runner only, launch the actual installed copy
// with no URL, flags, debugger, temporary browser profile or test menus.
#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#include <errno.h>
#include <sys/stat.h>

static int fail(const char *reason) {
    fprintf(stderr,"first-window: %s\n",reason);
    return 1;
}

// Use only bounds and metadata for this process. No window titles, screen
// capture permission, Apple events or interaction with the browser.
typedef struct { NSUInteger browsers, offers; } WindowCounts;

static WindowCounts counts(pid_t pid) {
    WindowCounts found={0};
    NSArray *windows=CFBridgingRelease(CGWindowListCopyWindowInfo(
        kCGWindowListOptionOnScreenOnly|kCGWindowListExcludeDesktopElements,kCGNullWindowID));
    for(NSDictionary *item in windows) {
        if([item[(id)kCGWindowOwnerPID] intValue]!=pid ||
           [item[(id)kCGWindowAlpha] doubleValue]<0.9) continue;
        CGRect bounds;
        if(!CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)item[(id)kCGWindowBounds],&bounds))
            continue;
        if([item[(id)kCGWindowLayer] intValue]==0 && bounds.size.width>=500 && bounds.size.height>=300)
            found.browsers++;
        // The native migration panel has a 424-point column and two 28-point margins.
        if(fabs(bounds.size.width-480)<=2 && bounds.size.height>=245 && bounds.size.height<=530)
            found.offers++;
    }
    return found;
}

static void pump(void) {
    [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.2]];
}

static int launch(NSURL *url,BOOL expectOffer) {
    __block NSRunningApplication *launched=nil;
    __block BOOL done=NO;
    [NSWorkspace.sharedWorkspace openApplicationAtURL:url configuration:NSWorkspaceOpenConfiguration.configuration
        completionHandler:^(NSRunningApplication *app,NSError *error) {
            dispatch_async(dispatch_get_main_queue(),^{ launched=error ? nil : app; done=YES; });
        }];
    NSDate *until=[NSDate dateWithTimeIntervalSinceNow:30];
    while(!done && until.timeIntervalSinceNow>0) pump();
    if(![launched.bundleIdentifier isEqual:@"com.browsy.desktop"] ||
       ![launched.bundleURL.URLByResolvingSymlinksInPath.path isEqual:url.path] || launched.processIdentifier<2)
        return fail("Launch Services did not start the installed app");

    // The regular window must remain visible through startup. A splash
    // screen, activation alone or a later URL cannot pass this check.
    NSInteger stable=0;
    BOOL unexpectedOffer=NO;
    while(!launched.terminated && until.timeIntervalSinceNow>0 && stable<15) {
        pump();
        WindowCounts seen=counts(launched.processIdentifier);
        if(seen.offers>(NSUInteger)expectOffer) { unexpectedOffer=YES; break; }
        if(launched.finishedLaunching && launched.active && seen.browsers==1 &&
           seen.offers==(NSUInteger)expectOffer) stable++;
        else stable=0;
    }
    if(![launched terminate]) return fail("could not quit the fresh install");
    until=[NSDate dateWithTimeIntervalSinceNow:15];
    while(!launched.terminated && until.timeIntervalSinceNow>0) pump();
    if(!launched.terminated) return fail("browser did not quit normally");
    if(unexpectedOffer) return fail("unexpected or repeated welcome panel");
    if(stable<15) return fail("expected browser and welcome window counts did not stabilize");
    return 0;
}

static BOOL missing(NSString *path) {
    struct stat info;
    return lstat(path.fileSystemRepresentation,&info)<0 && errno==ENOENT;
}

static NSData *exampleBackup(void) {
    NSDictionary *space=@{@"id":@"docs",@"title":@"Docs",@"newContainerIDs":@[@{@"pinned":@{}},@"folder"]};
    NSDictionary *folder=@{@"id":@"folder",@"data":@{@"itemContainer":@{}},@"childrenIds":@[@"first"]};
    NSDictionary *page=@{@"id":@"first",@"data":@{@"tab":@{@"savedTitle":@"Test",
        @"savedURL":@"https://example.invalid/first"}}};
    NSDictionary *container=@{@"spaces":@[@"docs",space],@"items":@[@"folder",folder,@"first",page]};
    return [NSJSONSerialization dataWithJSONObject:@{@"sidebar":@{@"containers":@[@{@"global":@{}},container]}}
                                           options:0 error:nil];
}

int main(int argc,const char **argv) {
    @autoreleasepool {
        NSDictionary *env=NSProcessInfo.processInfo.environment;
        if(argc!=2 || ![env[@"GITHUB_ACTIONS"] isEqual:@"true"] ||
           ![env[@"RUNNER_ENVIRONMENT"] isEqual:@"github-hosted"] ||
           ![env[@"GITHUB_JOB"] isEqual:@"upgrade"] || ![env[@"RUNNER_OS"] isEqual:@"macOS"] ||
           ![env[@"RUNNER_ARCH"] isEqual:@"ARM64"] || ![env[@"RUNNER_TEMP"] hasPrefix:@"/"])
            return fail("requires the hosted Mac upgrade job");
        NSString *temp=[env[@"RUNNER_TEMP"] stringByResolvingSymlinksInPath];
        NSURL *url=[NSURL fileURLWithPath:@(argv[1]) isDirectory:YES].URLByResolvingSymlinksInPath;
        if(![url.path hasPrefix:[temp stringByAppendingPathComponent:@"install pair."]] ||
           ![url.path hasSuffix:@"/Temporary home/Applications/Browsy.app"] ||
           [NSRunningApplication runningApplicationsWithBundleIdentifier:@"com.browsy.desktop"].count)
            return fail("expected one closed, temporary installation");
        NSString *support=[NSHomeDirectory() stringByAppendingPathComponent:@"Library/Application Support"];
        if(![NSHomeDirectory() isEqual:env[@"HOME"]] || ![support.stringByResolvingSymlinksInPath isEqual:support])
            return fail("expected the disposable runner home");
        for(NSString *name in @[@"JBrowse",@"Browsy",@"Arc",@"Google/Chrome"])
            if(!missing([support stringByAppendingPathComponent:name]))
                return fail("expected an untouched Mac user");

        // Dated backup discovery was introduced in 0.1.13. An upgrade check
        // against a historical target still exercises an ordinary first launch.
        NSString *version=[[NSBundle bundleWithURL:url] objectForInfoDictionaryKey:@"BrowsyReleaseVersion"];
        if(!version.length || ![env[@"TARGET_TAG"] isEqual:[@"v" stringByAppendingString:version]])
            return fail("unexpected installed version");
        BOOL offer=[version compare:@"0.1.13" options:NSNumericSearch]!=NSOrderedAscending;
        NSFileManager *files=NSFileManager.defaultManager;
        NSString *arc=[support stringByAppendingPathComponent:@"Arc"];
        NSString *backup=[arc stringByAppendingPathComponent:@"StorableSidebar.2026-01-02-03-04-05-006.json"];
        NSData *data=exampleBackup();
        if(offer && (mkdir(arc.fileSystemRepresentation,0700)!=0 ||
                     ![data writeToFile:backup options:NSDataWritingWithoutOverwriting error:nil]))
            return fail("could not create an isolated Arc backup");
        if(launch(url,offer)) return 1;
        if(![files fileExistsAtPath:[support stringByAppendingPathComponent:@"Browsy/Default/Preferences"]])
            return fail("first launch did not create the ordinary profile");
        puts("Verified an active browser window on the first launch with no URL and a fresh Mac profile.");
        if(offer) {
            NSString *sidebar=[support stringByAppendingPathComponent:@"Browsy/Sidebar.json"];
            if(!missing(sidebar)) return fail("first launch imported without confirmation");
            if(launch(url,NO)) return 1;
            if(!missing(sidebar) || ![data isEqual:[NSData dataWithContentsOfFile:backup]])
                return fail("unconfirmed import or modified original after restart");
            puts("Verified one offer for a lone dated Arc backup, none on restart, and no unconfirmed import.");
        }
        return 0;
    }
}
