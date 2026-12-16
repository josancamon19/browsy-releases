// On the disposable upgrade runner only, launch the actual installed copy
// with no URL, flags, debugger, temporary browser profile or test menus.
#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>

static int fail(const char *reason) {
    fprintf(stderr,"first-window: %s\n",reason);
    return 1;
}

// Use only bounds and metadata for this process. No window titles, screen
// capture permission, Apple events or interaction with the browser.
static BOOL hasWindow(pid_t pid) {
    NSArray *windows=CFBridgingRelease(CGWindowListCopyWindowInfo(
        kCGWindowListOptionOnScreenOnly|kCGWindowListExcludeDesktopElements,kCGNullWindowID));
    for(NSDictionary *item in windows) {
        if([item[(id)kCGWindowOwnerPID] intValue]!=pid ||
           [item[(id)kCGWindowLayer] intValue]!=0 ||
           [item[(id)kCGWindowAlpha] doubleValue]<0.9) continue;
        CGRect bounds;
        if(CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)item[(id)kCGWindowBounds],&bounds)
           && bounds.size.width>=500 && bounds.size.height>=300) return YES;
    }
    return NO;
}

static void pump(void) {
    [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.2]];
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
        for(NSString *name in @[@"JBrowse",@"Browsy"])
            if([NSFileManager.defaultManager fileExistsAtPath:[support stringByAppendingPathComponent:name]])
                return fail("expected an untouched Mac user");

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
        while(!launched.terminated && until.timeIntervalSinceNow>0 && stable<15) {
            pump();
            if(launched.finishedLaunching && launched.active && hasWindow(launched.processIdentifier)) stable++;
            else stable=0;
        }
        if(![launched terminate]) return fail("could not quit the fresh install");
        until=[NSDate dateWithTimeIntervalSinceNow:15];
        while(!launched.terminated && until.timeIntervalSinceNow>0) pump();
        if(!launched.terminated) return fail("browser did not quit normally");
        if(stable<15) return fail("no stable browser window after an ordinary first launch");
        if(![NSFileManager.defaultManager fileExistsAtPath:
             [support stringByAppendingPathComponent:@"Browsy/Default/Preferences"]])
            return fail("first launch did not create the ordinary profile");
        puts("Verified an active browser window on the first launch with no URL and a fresh Mac profile.");
        return 0;
    }
}
