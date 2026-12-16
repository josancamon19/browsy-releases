// Only linked into the opt-in site test target. The runner can press specific
// native buttons and read synthetic tab IDs. It cannot provide URLs or scripts.
#ifndef BROWSY_TEST_BUILD
#error This test may not be linked into the browser
#endif
#import "Browser.h"

static NSString *directory;
static NSUInteger indexOfPress;
static NSTimeInterval deadline;
static NSSet<NSString *> *names;
static NSUInteger attempts;

static void pressNext(void) {
    if (NSProcessInfo.processInfo.systemUptime>deadline) return;
    NSString *key=[NSString stringWithFormat:@"button-%lu",(unsigned long)indexOfPress];
    NSString *file=[directory stringByAppendingPathComponent:key];
    NSString *name=[NSString stringWithContentsOfFile:file encoding:NSUTF8StringEncoding error:nil];
    if ([name isEqual:@"stop"]) return;
    if (name && [names containsObject:name]) {
        id<BrowsyWindow> win=NSApp.appleScriptWindows.firstObject;
        BOOL sidebar=NO, match=NO;
        for (NSView *candidate in win.nativeHandle.contentView.subviews) {
            if (![candidate isKindOfClass:BrowsyRail.class] || candidate.hidden) continue;
            sidebar=YES;
            // History, Downloads and Extensions can each have an open tab
            // with the same title. Exercise the actual footer shortcuts.
            BOOL manager=[@[@"Downloads",@"History",@"Extensions"] containsObject:name];
            NSArray *items=[candidate valueForKey:manager ? @"footer" : @"buttons"];
            for (NSButton *button in items) {
                if (![button.title isEqual:name]) continue;
                match=YES;
                if (!button.enabled || NSIsEmptyRect(button.visibleRect)) continue;
                [button performClick:nil];
                indexOfPress++;
                attempts=0;
                dispatch_after(dispatch_time(DISPATCH_TIME_NOW,70*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
                    NSDictionary *report=@{@"tabs":@(win.tabs.count),@"active":@(win.activeTab.uniqueID.longLongValue)};
                    NSData *data=[NSJSONSerialization dataWithJSONObject:report options:0 error:nil];
                    [data writeToFile:[file stringByAppendingString:@".json"] atomically:YES];
                    pressNext();
                });
                return;
            }
        }
        if (++attempts==30) {
            NSDictionary *state=@{@"windows":@(NSApp.appleScriptWindows.count),@"tabs":@(win.tabs.count),
                @"sidebar":@(sidebar),@"found":@(match),@"visible":@(win.nativeHandle.isVisible)};
            NSData *data=[NSJSONSerialization dataWithJSONObject:state options:0 error:nil];
            [data writeToFile:[file stringByAppendingString:@".status"] atomically:YES];
        }
    }
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,60*NSEC_PER_MSEC),dispatch_get_main_queue(),^{pressNext();});
}

void BrowsyRunNativeTests(int count,const char **args) {
    if (![NSBundle.mainBundle.bundleIdentifier isEqual:@"com.browsy.desktop.buttons-test"]) exit(2);
    for(int i=1;i<count;i++) {
        NSString *arg=@(args[i]);
        if([arg hasPrefix:@"--user-data-dir="]) directory=[arg substringFromIndex:@"--user-data-dir=".length];
    }
    if (![directory.lastPathComponent hasPrefix:@"browsy-agent."]) exit(2);
    names=[NSSet setWithArray:@[@"Gmail",@"Calendar",@"ChatGPT",@"Claude",@"GitHub",@"localhost:3000",
                               @"localhost:5173",@"Downloads",@"History",@"Extensions",@"Start Page"]];
    deadline=NSProcessInfo.processInfo.systemUptime+240;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,500*NSEC_PER_MSEC),dispatch_get_main_queue(),^{pressNext();});
}
