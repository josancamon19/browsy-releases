// Clean GitHub-hosted Mac only. Observe only our installed process's window
// dimensions. No screen capture, keystrokes, debugger, or accessibility access.
#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>

static void require(BOOL valid,const char *why) {
    if (!valid) { fprintf(stderr,"First run check failed: %s\n",why);exit(2); }
}
static void tick(void) {
    [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.1]];
}
static void verify(NSURL *app,BOOL first) {
    __block NSRunningApplication *process;
    __block BOOL started=NO;
    [NSWorkspace.sharedWorkspace openApplicationAtURL:app
        configuration:NSWorkspaceOpenConfiguration.configuration
        completionHandler:^(NSRunningApplication *running,NSError *error) {
            dispatch_async(dispatch_get_main_queue(),^{
                process=error?nil:running;
                started=YES;
            });
        }];
    double deadline=NSProcessInfo.processInfo.systemUptime+40;
    while (!started && NSProcessInfo.processInfo.systemUptime<deadline) tick();
    require(process.processIdentifier>1 && [process.bundleIdentifier isEqual:@"com.browsy.desktop"] &&
            [process.bundleURL.URLByResolvingSymlinksInPath.path isEqual:app.path],"unexpected process");
    int stable=0;
    while (!process.terminated && stable<32 && NSProcessInfo.processInfo.systemUptime<deadline) {
        @autoreleasepool {
            tick();
            int browser=0,welcome=0;
            NSArray *windows=CFBridgingRelease(CGWindowListCopyWindowInfo(
                kCGWindowListOptionOnScreenOnly|kCGWindowListExcludeDesktopElements,kCGNullWindowID));
            for (NSDictionary *item in windows) {
                if ([item[(id)kCGWindowOwnerPID] intValue]!=process.processIdentifier ||
                    [item[(id)kCGWindowAlpha] doubleValue]<0.9) continue;
                CGRect frame;
                if (!CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)item[(id)kCGWindowBounds],&frame)) continue;
                if (frame.size.width>=500 && frame.size.height>=300 && ![item[(id)kCGWindowLayer] integerValue]) ++browser;
                if (frame.size.width>=478 && frame.size.width<=482 && frame.size.height>=245 && frame.size.height<=530) ++welcome;
            }
            require(welcome<=1 && (first || !welcome),"repeated welcome window");
            if (browser==1 && welcome==(first?1:0) && process.finishedLaunching && process.active) ++stable;
            else stable=0;
        }
    }
    require([process terminate],"could not quit test process");
    deadline=NSProcessInfo.processInfo.systemUptime+20;
    while (!process.terminated && NSProcessInfo.processInfo.systemUptime<deadline) tick();
    require(process.terminated && stable==32,"unstable window count");
    puts(first?"PASS First launch offered one welcome window with only an Arc backup available":
        "PASS Restart showed the browser without offering onboarding again");
}

int main(int argc,char **argv) {
    @autoreleasepool {
        NSDictionary *env=NSProcessInfo.processInfo.environment;
        require(argc==2 && [env[@"GITHUB_ACTIONS"] isEqual:@"true"] &&
            [env[@"RUNNER_ENVIRONMENT"] isEqual:@"github-hosted"] && [env[@"RUNNER_OS"] isEqual:@"macOS"] &&
            [env[@"RUNNER_ARCH"] isEqual:@"ARM64"] && [env[@"GITHUB_JOB"] isEqual:@"check"] &&
            [env[@"GITHUB_REF"] isEqual:@"refs/heads/verify/first-run-013"] &&
            [env[@"GITHUB_REPOSITORY"] isEqual:@"josancamon19/browsy-releases"] &&
            [env[@"GITHUB_EVENT_NAME"] isEqual:@"workflow_dispatch"] &&
            [env[@"TAG"] isEqual:@"v0.1.13"] && [NSHomeDirectory() isEqual:env[@"HOME"]],"expected an isolated runner");
        NSURL *app=[NSURL fileURLWithPath:@(argv[1]) isDirectory:YES].URLByResolvingSymlinksInPath;
        NSString *temp=[env[@"RUNNER_TEMP"] stringByResolvingSymlinksInPath];
        require([app.path hasPrefix:[temp stringByAppendingString:@"/"]] &&
            [app.path hasSuffix:@"/Applications/Browsy.app"] &&
            ![NSRunningApplication runningApplicationsWithBundleIdentifier:@"com.browsy.desktop"].count,"expected an idle test installation");
        NSString *support=[NSHomeDirectory() stringByAppendingPathComponent:@"Library/Application Support"];
        NSFileManager *fs=NSFileManager.defaultManager;
        NSString *profile=[support stringByAppendingPathComponent:@"Browsy"];
        require(![fs fileExistsAtPath:profile],"expected an unused profile");
        verify(app,YES);
        require([fs fileExistsAtPath:[profile stringByAppendingPathComponent:@"Default/Preferences"]],"no preferences");
        verify(app,NO);
        require(![fs fileExistsAtPath:[profile stringByAppendingPathComponent:@"Sidebar.json"]],"unexpected automatic import");
        puts("PASS No sidebar was saved without confirmation");
        return 0;
    }
}
