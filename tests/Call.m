// This is only a test of the real, unaided desktop prompt on a fresh VM.
// The only input sent to a Chromium permission bubble is Escape.
#if !defined(BROWSY_TEST_BUILD) || !defined(BROWSY_CALL_TEST) || defined(BROWSY_BACKGROUND)
#error Requires a disposable hosted desktop
#endif
#import "Browser.h"
#import "Media.h"
#import <Carbon/Carbon.h>

static void escape(NSWindow *window) {
    for (int down=1;down>=0;down--) {
        NSEvent *event=[NSEvent keyEventWithType:down?NSEventTypeKeyDown:NSEventTypeKeyUp location:NSZeroPoint
            modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:window.windowNumber context:nil
            characters:@"\033" charactersIgnoringModifiers:@"\033" isARepeat:NO keyCode:kVK_Escape];
        [NSApp postEvent:event atStart:NO];
    }
}

static void mark(NSString *root,NSString *file,NSString *value) {
    if (![value writeToFile:[root stringByAppendingPathComponent:file] atomically:YES
        encoding:NSUTF8StringEncoding error:nil]) exit(2);
}

static BOOL panelCheck(void) {
    NSMenu *menu=NSApp.mainMenu.itemArray.firstObject.submenu;
    NSMenuItem *item=[menu itemWithTitle:@"Camera, Mic & Screen Sharing…"];
    if (!item || ![item.target validateMenuItem:item]) return NO;
    for (int i=0;i<2;i++) if (![NSApp sendAction:item.action to:item.target from:item]) return NO;
    NSPanel *panel=nil;
    for (NSPanel *candidate in NSApp.windows) {
        if (!candidate.visible || ![candidate.title isEqual:@"Camera, Mic & Screen Sharing"]) continue;
        if (panel || ![candidate isKindOfClass:NSPanel.class]) return NO;
        panel=candidate;
    }
    if (!panel || panel.restorable || !panel.excludedFromWindowsMenu ||
        !(panel.collectionBehavior & NSWindowCollectionBehaviorFullScreenAuxiliary)) return NO;
    NSButton *done=nil;
    NSInteger actions=0,statuses=0;
    for (NSView *element in panel.contentView.subviews) {
        if ([element isKindOfClass:NSButton.class]) {
            NSButton *button=(NSButton *)element;
            if ([button.title isEqual:@"Done"]) done=button;
            else if (button.enabled && [@[@"Ask macOS…",@"System Settings…",@"Site Settings…",@"Check Again"] containsObject:button.title]) actions++;
        }
        if ([element isKindOfClass:NSTextField.class] && [element.identifier hasSuffix:@"Status"] &&
            ((NSTextField *)element).stringValue.length) statuses++;
    }
    if (statuses!=3 || actions!=3 || !done) return NO;
    [done performClick:nil];
    return !panel.visible;
}

void BrowsyRunNativeTests(int count,const char **args) {
    NSDictionary *env=NSProcessInfo.processInfo.environment;
    if (![env[@"GITHUB_ACTIONS"] isEqual:@"true"] || ![env[@"RUNNER_ENVIRONMENT"] isEqual:@"github-hosted"] ||
        ![NSBundle.mainBundle.bundleIdentifier isEqual:@"com.browsy.desktop.test.call"]) exit(2);
    NSString *root=nil;
    BOOL testStore=NO;
    NSURL *link=[NSURL URLWithString:@(args[count-1])];
    if (![link.scheme isEqual:@"http"] || ![link.host isEqual:@"127.0.0.1"] || !link.port ||
        ![@[@"/video",@"/audio",@"/call",@"/display"] containsObject:link.path]) exit(2);
    for (int i=1;i<count;i++) {
        NSString *arg=@(args[i]);
        if ([arg isEqual:@"--use-mock-keychain"]) testStore=YES;
        if ([arg hasPrefix:@"--user-data-dir="]) root=[arg substringFromIndex:@"--user-data-dir=".length];
    }
    if (!testStore || ![root.lastPathComponent hasPrefix:@"browsy-agent."] ||
        ![root.stringByDeletingLastPathComponent.stringByStandardizingPath isEqual:NSTemporaryDirectory().stringByStandardizingPath]) exit(2);
    [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidFinishLaunchingNotification
        object:nil queue:nil usingBlock:^(NSNotification *note) {
        [NSApp activate];
        __block NSInteger stage=0;
        __block NSArray *before;
        [NSTimer scheduledTimerWithTimeInterval:0.1 repeats:YES block:^(NSTimer *timer) {
            id<BrowsyWindow> win=NSApp.appleScriptWindows.firstObject;
            NSWindow *window=win.nativeHandle;
            if (!window || ![win.activeTab.URL isEqual:link.absoluteString] || win.activeTab.loading.boolValue) return;
            if (stage<2 && (!NSApp.active || !window.keyWindow)) {
                [NSApp activate];
                [window makeKeyAndOrderFront:nil];
                return;
            }
            if (!stage) {
                if (![NSApp.mainMenu.itemArray.firstObject.submenu itemWithTitle:@"Camera, Mic & Screen Sharing…"]) return;
                if ([link.path isEqual:@"/call"] || [link.path isEqual:@"/display"]) {
                    NSRect frame=window.screen.visibleFrame;
                    NSRect small=NSMakeRect(NSMinX(frame)+12,NSMaxY(frame)-478,640,466);
                    [window setFrame:small display:YES];
                }
                if (!panelCheck()) {
                    [timer invalidate];
                    mark(root,@"panel-result",@"Failed to open or dismiss exactly one complete Mac access panel");
                    return;
                }
                stage++;
                return;
            }
            if (stage==1) {
                if (([link.path isEqual:@"/call"] || [link.path isEqual:@"/display"]) &&
                    (NSWidth(window.frame)>680 || NSHeight(window.frame)>500)) {
                    [timer invalidate];
                    mark(root,@"panel-result",@"The compact call window failed to resize");
                    return;
                }
                before=[NSApp.windows filteredArrayUsingPredicate:[NSPredicate predicateWithBlock:^BOOL(NSWindow *item,NSDictionary *unused) {
                    return item.visible;
                }]];
                stage++;
                mark(root,@"panel-result",@"ready");
                return;
            }
            for (NSWindow *item in NSApp.windows) {
                if (item==window || !item.visible || [before containsObject:item] || !item.screen ||
                    NSWidth(item.frame)<160 || NSHeight(item.frame)<70 ||
                    !NSIntersectsRect(item.screen.visibleFrame,item.frame)) continue;
                [timer invalidate];
                dispatch_after(dispatch_time(DISPATCH_TIME_NOW,300*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
                    if (!item.visible) {
                        mark(root,@"prompt-result",@"The new window disappeared before Escape");
                        return;
                    }
                    BOOL fits=NSContainsRect(item.screen.frame,NSInsetRect(item.frame,2,2));
                    NSString *message=[NSString stringWithFormat:@"%@ %@ %.0f × %.0f, browser %.0f × %.0f",
                        fits?@"visible":@"clipped",NSStringFromClass(item.class),NSWidth(item.frame),NSHeight(item.frame),
                        NSWidth(window.frame),NSHeight(window.frame)];
                    mark(root,@"prompt-result",message);
                    escape(NSApp.keyWindow ?: item);
                });
                return;
            }
        }];
    }];
}
