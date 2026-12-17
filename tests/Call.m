// Observe only Chromium's own windows on a fresh VM. Escape is the only
// input sent to the prompt. Never select a source or drive the macOS picker.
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

static NSWindow *newPrompt(NSWindow *window,NSArray *before) {
    for (NSWindow *item in NSApp.windows) {
        if (item==window || !item.visible || [before containsObject:item] || !item.screen ||
            NSWidth(item.frame)<160 || NSHeight(item.frame)<70 ||
            !NSIntersectsRect(item.screen.visibleFrame,item.frame)) continue;
        return item;
    }
    return nil;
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
    BOOL pickerGuidance=NO,screenSettings=NO;
    for (NSView *element in panel.contentView.subviews) {
        if ([element isKindOfClass:NSButton.class]) {
            NSButton *button=(NSButton *)element;
            if (button.tag==BrowsyScreen && [button.title isEqual:@"System Settings…"]) screenSettings=YES;
            if ([button.title isEqual:@"Done"]) done=button;
            else if (button.enabled && [@[@"Ask macOS…",@"System Settings…",@"Site Settings…",@"Check Again"] containsObject:button.title]) actions++;
        }
        if ([element isKindOfClass:NSTextField.class] && [element.identifier hasSuffix:@"Status"] &&
            ((NSTextField *)element).stringValue.length) {
            statuses++;
            if ([element.identifier isEqual:@"screenStatus"] &&
                [((NSTextField *)element).stringValue containsString:@"each time"]) pickerGuidance=YES;
        }
    }
    if (statuses!=3 || actions!=3 || !done || !pickerGuidance || !screenSettings) return NO;
    [done performClick:nil];
    return !panel.visible;
}

void BrowsyRunNativeTests(int count,const char **args) {
    NSDictionary *env=NSProcessInfo.processInfo.environment;
    if (![env[@"GITHUB_ACTIONS"] isEqual:@"true"] || ![env[@"RUNNER_ENVIRONMENT"] isEqual:@"github-hosted"] ||
        ![env[@"RUNNER_OS"] isEqual:@"macOS"] || ![env[@"RUNNER_ARCH"] isEqual:@"ARM64"] ||
        ![env[@"RUNNER_TEMP"] hasPrefix:@"/"] ||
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
        __block enum { OpenPanel, ClosePanel, AwaitPrompt, CheckPrompt, AwaitDismissal, CheckDismissal } stage=OpenPanel;
        __block NSArray *before;
        __block NSInteger attempt=1;
        __block __weak NSWindow *prompt;
        __block NSTimeInterval since;
        [NSTimer scheduledTimerWithTimeInterval:0.1 repeats:YES block:^(NSTimer *timer) {
            id<BrowsyWindow> win=NSApp.appleScriptWindows.firstObject;
            NSWindow *window=win.nativeHandle;
            if (!window || ![win.activeTab.URL isEqual:link.absoluteString] || win.activeTab.loading.boolValue) return;
            if (stage<AwaitPrompt && (!NSApp.active || !window.keyWindow)) {
                [NSApp activate];
                [window makeKeyAndOrderFront:nil];
                return;
            }
            if (stage==OpenPanel) {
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
                stage=ClosePanel;
                return;
            }
            if (stage==ClosePanel) {
                if (([link.path isEqual:@"/call"] || [link.path isEqual:@"/display"]) &&
                    (NSWidth(window.frame)>680 || NSHeight(window.frame)>500)) {
                    [timer invalidate];
                    mark(root,@"panel-result",@"The compact call window failed to resize");
                    return;
                }
                before=[NSApp.windows filteredArrayUsingPredicate:[NSPredicate predicateWithBlock:^BOOL(NSWindow *item,NSDictionary *unused) {
                    return item.visible;
                }]];
                stage=AwaitPrompt;
                mark(root,@"panel-result",@"ready");
                return;
            }
            // Only a trusted click on the fixture sets this attempt's title.
            NSString *token=[NSString stringWithFormat:@"prompt-%ld",(long)attempt];
            if (![win.activeTab.title isEqual:token]) return;
            NSWindow *item=newPrompt(window,before);
            NSTimeInterval now=NSProcessInfo.processInfo.systemUptime;
            if (stage==AwaitPrompt) {
                if (!item) return;
                prompt=item;
                since=now;
                stage=CheckPrompt;
                return;
            }
            if (stage==CheckPrompt) {
                if (!prompt.visible || !prompt.screen) {
                    [timer invalidate];
                    mark(root,token,@"The new window disappeared before Escape");
                    return;
                }
                if (now-since<0.3) return;
                BOOL fits=NSContainsRect(prompt.screen.frame,NSInsetRect(prompt.frame,2,2));
                NSString *message=[NSString stringWithFormat:@"%@ %@ %.0f × %.0f, browser %.0f × %.0f",
                    fits?@"visible":@"clipped",NSStringFromClass(prompt.class),NSWidth(prompt.frame),NSHeight(prompt.frame),
                    NSWidth(window.frame),NSHeight(window.frame)];
                mark(root,token,message);
                stage=AwaitDismissal;
                escape(NSApp.keyWindow ?: prompt);
                return;
            }
            if (stage==AwaitDismissal) {
                if (prompt.visible || item) return;
                since=now;
                stage=CheckDismissal;
                return;
            }
            NSString *closed=[token stringByAppendingString:@"-closed"];
            if (prompt.visible || item) {
                [timer invalidate];
                mark(root,closed,@"A prompt reappeared after Escape");
                return;
            }
            if (now-since<0.5) return;
            if (attempt==1 && [link.path isEqual:@"/display"]) {
                prompt=nil;
                attempt++;
                stage=AwaitPrompt;
            } else [timer invalidate];
            mark(root,closed,@"dismissed");
        }];
    }];
}
