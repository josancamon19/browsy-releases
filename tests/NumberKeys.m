// Only linked into the non-activating app with a generated local profile.
#if !defined(BROWSY_TEST_BUILD) || !defined(BROWSY_BACKGROUND)
#error Expected the background number-key test bundle
#endif
#import "Browser.h"
#import <Carbon/Carbon.h>

static NSNumber *primary,*other;
static NSString *alphaID,*betaID,*gammaID,*firstLive,*lastLive;
static int step;

static NSEvent *key(NSWindow *window,int digit,NSEventModifierFlags flags) {
    static const unsigned short codes[]={kVK_ANSI_0,kVK_ANSI_1,kVK_ANSI_2,kVK_ANSI_3,kVK_ANSI_4,
        kVK_ANSI_5,kVK_ANSI_6,kVK_ANSI_7,kVK_ANSI_8,kVK_ANSI_9};
    NSString *text=[NSString stringWithFormat:@"%d",digit];
    return [NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:flags
        timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:window.windowNumber context:nil
        characters:text charactersIgnoringModifiers:text isARepeat:NO
        keyCode:(flags&NSEventModifierFlagNumericPad) ? kVK_ANSI_Keypad1 : codes[digit]];
}

// Deliver directly to this NSApplication so the real local monitor runs.
// No system events, Accessibility input or foreground activation.
static NSString *sendNumber(id<BrowsyWindow> win,NSEvent *event) {
    if (!event.window || event.window!=win.nativeHandle) return nil;
    [NSApp sendEvent:event];
    return win.activeTab.uniqueID;
}

static NSString *press(id<BrowsyWindow> win,int digit) {
    return sendNumber(win,key(win.nativeHandle,digit,NSEventModifierFlagCommand));
}

static BrowsyRail *railFor(id<BrowsyWindow> win) {
    for(NSView *v in win.nativeHandle.contentView.subviews)
        if([v isKindOfClass:BrowsyRail.class] && !v.hidden) return (BrowsyRail *)v;
    return nil;
}

static BOOL tooltip(id<BrowsyWindow> win,NSString *title,NSString *hint) {
    for(NSButton *button in [railFor(win) valueForKey:@"buttons"])
        if([button.title isEqual:title]) return [button.toolTip containsString:hint];
    return NO;
}

static id<BrowsyWindow> opened(NSString *path) {
    for(id<BrowsyWindow> win in NSApp.appleScriptWindows) {
        NSURL *url=[NSURL URLWithString:win.activeTab.URL ?: @""];
        if([url.host isEqual:@"127.0.0.1"] && [url.path isEqual:path] && !win.activeTab.loading.boolValue) return win;
    }
    return nil;
}

// Chromium assigns new window and tab IDs on restart. Record them before
// sending a key, including for restored tabs that have not loaded yet.
static NSDictionary *restoredTabs(id<BrowsyWindow> win) {
    NSMutableDictionary *ids=[NSMutableDictionary dictionary];
    for(id<BrowsyTab> tab in win.tabs) {
        NSURL *url=[NSURL URLWithString:tab.URL ?: @""];
        if(![url.host isEqual:@"127.0.0.1"] || !url.path.length || !tab.uniqueID.length) return nil;
        ids[url.path]=tab.uniqueID;
    }
    return ids;
}

static NSString *checkRestoredNumbers(void) {
    static NSDictionary *tabs,*otherTabs;
    id<BrowsyWindow> win=nil,second=nil;
    NSArray *windows=NSApp.appleScriptWindows;
    if(windows.count>2) return @"An extra window reopened";
    for(id<BrowsyWindow> candidate in windows) {
        if(!candidate.mode.length) return nil;
        if(![candidate.mode isEqual:@"normal"]) return @"A private window reopened";
        if(candidate.tabs.count==8) win=candidate;
        if(candidate.tabs.count==2) second=candidate;
    }
    if(!win || !second) return step ? @"A shortcut added or lost a restored tab" : nil;
    if(!step) {
        tabs=restoredTabs(win);
        otherTabs=restoredTabs(second);
        if(!tabs || !otherTabs || win.activeTab.loading.boolValue || second.activeTab.loading.boolValue) return nil;
        if(tabs.count!=8 || otherTabs.count!=2 || ![win.activeTab.uniqueID isEqual:tabs[@"/notes"]] ||
           ![second.activeTab.uniqueID isEqual:otherTabs[@"/Alpha"]])
            return @"The two regular windows did not restore their separate tabs";
    }

    // The last ordinary tab moved ahead of the editor before quitting.
    // Visit each restored selection for at least one turn of the run loop.
    NSArray *paths=@[@"/Gamma",@"/Alpha",@"/Beta",@"/last",@"/editor",@"/code",@"/docs",@"/notes",@"/notes"];
    if(step<9) {
        int digit=step+1;
        // ⌘8 and ⌘9 both point to notes. Move away so ignoring ⌘9 fails.
        if(digit==9 && ![press(win,1) isEqual:tabs[@"/Gamma"]]) return @"Lost the restored first favorite";
        if(![press(win,digit) isEqual:tabs[paths[step]]] ||
           ![second.activeTab.uniqueID isEqual:otherTabs[@"/Alpha"]])
            return [NSString stringWithFormat:@"Restored ⌘%d selected the wrong tab or window",digit];
        step++;
        return nil;
    }
    if(![press(win,1) isEqual:tabs[@"/Gamma"]] || ![press(win,1) isEqual:tabs[@"/Gamma"]] ||
       ![press(second,4) isEqual:otherTabs[@"/other"]] || ![press(second,2) isEqual:otherTabs[@"/Alpha"]] ||
       ![win.activeTab.uniqueID isEqual:tabs[@"/Gamma"]] ||
       ![restoredTabs(win) isEqual:tabs] || ![restoredTabs(second) isEqual:otherTabs])
        return @"Restored shortcuts did not reuse each window's own tabs";
    return @"PASS";
}

// Read through Rust with the visible sidebar's revision. A cached button can
// still look selected even when the next scroll would fail to load its rows.
static NSString *checkNotes(id<BrowsyWindow> win,BrowsyRail *rail) {
    id<BrowsyTab> tab=win.activeTab;
    if(![tab.uniqueID isEqual:lastLive] || ![tab.URL hasSuffix:@"/notes"] ||
       tab.loading.boolValue || ![tab.title isEqual:@"Shortcut test"])
        return @"Expected the original loaded Notes tab";
    NSNumber *selected=@(tab.uniqueID.longLongValue);
    if(![rail.windowID isEqual:primary] || !rail.revision.unsignedLongLongValue ||
       ![rail.view[@"selection"] isEqual:selected] || ![rail.view[@"selected_saved"] isEqual:@0])
        return @"The sidebar lost the saved Notes selection";
    NSDictionary *reply=BrowsyRequest(@{@"op":@"rows",@"window":rail.windowID,
        @"revision":rail.revision,@"start":@0,@"count":@1});
    if(reply[@"error"])
        return [NSString stringWithFormat:@"Could not read Notes at revision %@ (%@)",rail.revision,reply[@"error"]];
    NSDictionary *row=[reply[@"rows"] firstObject];
    if(![row[@"name"] isEqual:@"Notes"] || ![row[@"url"] isEqual:tab.URL] ||
       ![row[@"tab"] isEqual:selected] || ![row[@"active"] boolValue] || [row[@"loading"] boolValue])
        return @"The saved Notes row did not match its active tab";
    return nil;
}

static NSString *checkNumbers(void) {
    if(!step) {
        id<BrowsyWindow> win=opened(@"/editor"),second=opened(@"/other"),privateWin=opened(@"/private");
        if(!win || !second || !privateWin || !tooltip(win,@"Alpha",@"⌘1")) return nil;
        primary=@(win.uniqueID.longLongValue);
        other=@(second.uniqueID.longLongValue);
        NSEventModifierFlags cmd=NSEventModifierFlagCommand;
        NSEvent *privateKey=key(privateWin.nativeHandle,1,cmd);
        if(!privateWin.mode.length || [privateWin.mode isEqual:@"normal"] ||
            privateKey.window!=privateWin.nativeHandle || BrowsyHandleNumberKey(privateKey))
            return @"A private window captured a favorite shortcut";
        if(BrowsyHandleNumberKey(key(win.nativeHandle,0,cmd)) || BrowsyHandleNumberKey(key(win.nativeHandle,1,0)))
            return @"Command-0 or a plain digit was consumed";
        for(NSNumber *flag in @[@(NSEventModifierFlagShift),@(NSEventModifierFlagControl),
                               @(NSEventModifierFlagOption),@(NSEventModifierFlagFunction)])
            if(BrowsyHandleNumberKey(key(win.nativeHandle,1,cmd|flag.unsignedIntegerValue)))
                return @"An extra modifier was ignored";

        alphaID=press(win,1);
        // Repeat in this same turn before the first new tile can be drawn.
        if(![press(win,1) isEqual:alphaID] || win.tabs.count!=2) return @"Repeated ⌘1 did not reuse the first favorite";
        if(!press(second,1) || second.tabs.count!=2 || [second.activeTab.uniqueID isEqual:alphaID])
            return @"A favorite was shared across windows";
        step++;
        return nil;
    }
    id<BrowsyWindow> win=BrowsyFindWindow(primary),second=BrowsyFindWindow(other);
    if(!win || !second) return @"Lost a regular window";
    if(step==1) {
        if(![win.activeTab.URL hasSuffix:@"/Alpha"] || ![second.activeTab.URL hasSuffix:@"/Alpha"] ||
            win.activeTab.loading.boolValue || second.activeTab.loading.boolValue) return nil;
        NSURL *base=[NSURL URLWithString:win.activeTab.URL].URLByDeletingLastPathComponent;
        for(NSString *path in @[@"code",@"docs",@"notes",@"last"])
            BrowsyOpen(primary,[base URLByAppendingPathComponent:path].absoluteString);
        betaID=press(win,2);
        gammaID=press(win,3);
        if(!betaID || !gammaID || win.tabs.count!=8) return @"⌘2 and ⌘3 did not open distinct favorites";
        step++;
        return nil;
    }
    if(step==2) {
        for(id<BrowsyTab> tab in win.tabs)
            if(tab.loading.boolValue || ![tab.title isEqual:@"Shortcut test"]) return nil;
        if(![win.tabs.lastObject.URL hasSuffix:@"/Gamma"] || ![win.activeTab.uniqueID isEqual:gammaID])
            return @"The final physical tab should be a favorite";
        NSMutableArray *live=[[win.tabs valueForKey:@"uniqueID"] mutableCopy];
        [live removeObjectsInArray:@[alphaID,betaID,gammaID]];
        if(live.count!=5) return @"Missing ordinary tabs";
        for(int digit=4;digit<=8;digit++)
            if(![press(win,digit) isEqual:live[digit-4]]) return @"⌘4…8 did not follow Chromium order";
        NSEvent *pad=key(win.nativeHandle,1,NSEventModifierFlagCommand|NSEventModifierFlagNumericPad);
        if(![sendNumber(win,pad) isEqual:alphaID] || ![press(win,9) isEqual:live.lastObject])
            return @"Keypad ⌘1 or last ordinary tab via ⌘9 failed";
        firstLive=live.lastObject;
        lastLive=live[3];
        if(!BrowsyMoveTab(primary,@(firstLive.longLongValue),@([live.firstObject longLongValue]),NO))
            return @"Could not reorder ordinary tabs";
        BrowsyEdit(@{@"op":@"move",@"id":@4,@"before":@2,@"parent":@1});
        step++;
        return nil;
    }
    if(step==3) {
        if(!tooltip(win,@"Gamma",@"⌘1") || !tooltip(win,@"Alpha",@"⌘2")) return nil;
        if(![press(win,1) isEqual:gammaID] || ![press(win,2) isEqual:alphaID] ||
            ![press(win,3) isEqual:betaID] || ![win.activeTab.URL hasSuffix:@"/Beta"] ||
            ![press(win,4) isEqual:firstLive] || ![press(win,9) isEqual:lastLive])
            return @"Reordered favorites or ordinary tabs did not keep their identities";
        NSString *error=checkNotes(win,railFor(win));
        if(error) return [error stringByAppendingString:@" before collapsing the sidebar"];
        BrowsyToggleSidebar(primary);
        step++;
        return nil;
    }
    if(step==6) return railFor(win)?nil:@"PASS";
    if(step==5) {
        // The hidden sequence returns to Notes with the original live tabs.
        BrowsyRail *rail=railFor(win);
        if(!rail) return nil;
        NSString *error=checkNotes(win,rail);
        if(error) return [error stringByAppendingString:@" after expanding the sidebar"];
        // Restore the collapsed window for the independent restart checks.
        BrowsyToggleSidebar(primary);
        step++;
        return nil;
    }
    if(railFor(win)) return nil;
    if(![press(win,1) isEqual:gammaID] || ![press(win,4) isEqual:firstLive] ||
        ![press(win,9) isEqual:lastLive] || railFor(win) || win.tabs.count!=8 ||
        second.tabs.count!=2 || ![second.activeTab.URL hasSuffix:@"/Alpha"])
        return @"Collapsed shortcuts changed the sidebar, tab count or second window";
    BrowsyToggleSidebar(primary);
    step++;
    return nil;
}

void BrowsyRunNativeTests(int count,const char **args) {
    NSString *root=nil;
    for(int i=1;i<count;i++)
        if([@(args[i]) hasPrefix:@"--user-data-dir="]) root=[@(args[i]) substringFromIndex:16];
    if(![root.lastPathComponent hasPrefix:@"browsy-agent."]) exit(2);
    NSString *output=[root stringByAppendingPathComponent:@"number-result"];
    BOOL restored=[NSFileManager.defaultManager fileExistsAtPath:output];
    if(restored) output=[root stringByAppendingPathComponent:@"number-restored-result"];
    __block int ticks=0;
    [NSTimer scheduledTimerWithTimeInterval:0.05 repeats:YES block:^(NSTimer *timer) {
        if(!NSApp.isRunning) return;
        NSString *result=NSApp.isActive ? @"Background app became active" :
            (restored ? checkRestoredNumbers() : checkNumbers());
        if(!result && ++ticks>400) result=[NSString stringWithFormat:@"Number keys timed out at step %d",step];
        if(!result) return;
        [timer invalidate];
        [result writeToFile:output atomically:YES encoding:NSUTF8StringEncoding error:NULL];
    }];
}
