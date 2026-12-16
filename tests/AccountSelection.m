// Test-only AppKit events on a disposable hosted runner. This object is
// never linked into the app, agent or developer's UI test bundle.
#if !defined(BROWSY_TEST_BUILD) || !defined(BROWSY_CHOOSER_TEST) || defined(BROWSY_BACKGROUND)
#error Expected the isolated account selection fixture
#endif
#import "Browser.h"

static void key(NSWindow *window, unsigned short code, unichar character) {
    NSString *text=[NSString stringWithCharacters:&character length:1];
    NSUInteger flags=code==125?NSEventModifierFlagFunction|NSEventModifierFlagNumericPad:0;
    for (int down=1;down>=0;down--) {
        NSEvent *event=[NSEvent keyEventWithType:down?NSEventTypeKeyDown:NSEventTypeKeyUp location:NSZeroPoint
            modifierFlags:flags timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:window.windowNumber
            context:nil characters:text charactersIgnoringModifiers:text isARepeat:NO keyCode:code];
        [NSApp postEvent:event atStart:NO];
    }
}

void BrowsyRunNativeTests(int count,const char **args) {
    NSDictionary *env=NSProcessInfo.processInfo.environment;
    if (![env[@"GITHUB_ACTIONS"] isEqual:@"true"] || ![env[@"RUNNER_ENVIRONMENT"] isEqual:@"github-hosted"] ||
        ![NSBundle.mainBundle.bundleIdentifier isEqual:@"com.browsy.desktop.chooser-test"]) exit(2);
    NSString *root=nil;
    BOOL testStore=NO;
    for(int i=1;i<count;i++){
        NSString *arg=@(args[i]);
        if([arg isEqual:@"--use-mock-keychain"]) testStore=YES;
        if([arg hasPrefix:@"--user-data-dir="]) root=[arg substringFromIndex:@"--user-data-dir=".length];
    }
    if (!testStore || ![root.lastPathComponent hasPrefix:@"browsy-agent."] ||
        ![root.stringByDeletingLastPathComponent.stringByStandardizingPath isEqual:NSTemporaryDirectory().stringByStandardizingPath]) exit(2);
    NSString *marker=[root stringByAppendingPathComponent:@"choose-generated-account"];
    NSString *report=[root stringByAppendingPathComponent:@"test-chooser-state"];
    [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidFinishLaunchingNotification
        object:nil queue:nil usingBlock:^(NSNotification *note) {
        [NSApp activate];
        [NSTimer scheduledTimerWithTimeInterval:0.1 repeats:YES block:^(NSTimer *timer) {
            id<BrowsyWindow> win=NSApp.appleScriptWindows.firstObject;
            NSWindow *window=win.nativeHandle;
            if(!window) return;
            if(!NSApp.isActive || !window.isKeyWindow) {
                [NSApp activate];
                [window makeKeyAndOrderFront:nil];
                return;
            }
            NSFileManager *fs=NSFileManager.defaultManager;
            if (![fs fileExistsAtPath:marker]) return;
            NSURL *address=[NSURL URLWithString:win.activeTab.URL];
            if(![address.scheme isEqual:@"http"] || ![address.host isEqual:@"127.0.0.1"] ||
                !address.port || ![address.path isEqual:@"/login"]) return;
            [fs removeItemAtPath:marker error:nil];
            int panels=0;
            for(NSWindow *panel in NSApp.windows) if(panel!=window && panel.isVisible) panels++;
            if(!panels) {
                [@"no suggestions" writeToFile:report atomically:YES encoding:NSUTF8StringEncoding error:nil];
                return;
            }
            key(window,125,NSDownArrowFunctionKey);
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW,400*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
                if ([win.activeTab.URL isEqual:address.absoluteString]) key(window,36,'\r');
                [@"selected" writeToFile:report atomically:YES encoding:NSUTF8StringEncoding error:nil];
            });
        }];
    }];
}
