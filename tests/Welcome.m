// Exercise the actual controls without ordering a panel on screen.
#if !defined(BROWSY_BACKGROUND) || !defined(BROWSY_TEST_BUILD) || !defined(BROWSY_ARC_FIXTURE)
#error Requires the background test bundle with generated sources
#endif
#import "Welcome.h"
#import "Import.h"
#import "ImportRoot.h"

static NSString *result, *sidebar, *originalTab;
static NSURL *sources;
static BrowsyWelcomePanel *panel;
static enum { Choose, SidebarOnly, StoreAdded, CancelChrome, Reopen, Stale, SaveArc, SaveChrome, Done, Restored,
    Refreshed, MarkdownPreview, InvalidHTML, HTMLPreview } step;

NSURL *BrowsyLocalSource(BOOL chrome) {
    return [sources URLByAppendingPathComponent:chrome?@"Chrome":@"Arc/StorableSidebar.json" isDirectory:chrome];
}
NSModalResponse BrowsyChooseSource(NSAlert *choice) { return NSAlertThirdButtonReturn; }
NSURL *BrowsySelectExport(NSOpenPanel *picker) {
    if (picker.allowsMultipleSelection || picker.canChooseDirectories || ![picker.prompt isEqual:@"Review"]) return nil;
    NSString *name=nil;
    if (step==MarkdownPreview && [picker.title isEqual:@"Import Arc tabs and folders"]) name=@"Arc.md";
    if ([picker.title isEqual:@"Import Chrome bookmarks"]) {
        if (step==InvalidHTML) name=@"Empty.html";
        if (step==HTMLPreview) name=@"Bookmarks.html";
    }
    return name?[sources.URLByDeletingLastPathComponent URLByAppendingPathComponent:name]:nil;
}
BOOL BrowsyReviewExport(NSAlert *alert) { return NO; }

static NSView *findView(NSView *view,NSString *name,BOOL text) {
    if (view.hidden) return nil;
    if (text ? ([view isKindOfClass:NSTextField.class] && [((NSTextField *)view).stringValue containsString:name])
             : [view.identifier isEqual:name]) return view;
    for (NSView *child in view.subviews) {
        NSView *match=findView(child,name,text);
        if (match) return match;
    }
    return nil;
}

static BOOL contains(NSString *text) { return findView(panel.contentView,text,YES)!=nil; }
static NSButton *button(NSString *name) {
    NSView *view=findView(panel.contentView,name,NO);
    return [view isKindOfClass:NSButton.class] && ((NSButton *)view).enabled ? (NSButton *)view : nil;
}

static BOOL saved(NSString *page) {
    NSString *url=[@"https://sample.invalid/" stringByAppendingString:page];
    return [BrowsyRequest(@{@"op":@"is_saved",@"url":url})[@"saved"] boolValue];
}

static BOOL chooseFile(BOOL chrome) {
    NSPopUpButton *picker=(id)button(@"importFile");
    if (![picker isKindOfClass:NSPopUpButton.class] || picker.numberOfItems!=3) return NO;
    NSMenuItem *choice=[picker itemAtIndex:chrome?2:1];
    return [choice.title containsString:chrome?@"Chrome":@"Arc"] &&
        [NSApp sendAction:choice.action to:choice.target from:choice];
}

static BOOL chooseProfile(void) {
    NSPopUpButton *picker=(id)button(@"chromeProfile");
    if (![picker isKindOfClass:NSPopUpButton.class] || !contains(@"chrome://version") || !contains(@"⇧⌘D") ||
        ![picker.itemTitles isEqual:@[@"Default",@"Profile 2",@"Profile 10",@"Profile 11"]] ||
        ![picker.titleOfSelectedItem isEqual:@"Default"]) return NO;
    // A mixed encrypted profile should offer an export, never a partial import.
    NSString *review=button(@"reviewChrome").title;
    [picker selectItemWithTitle:@"Profile 11"];
    if (![picker sendAction:picker.action to:picker.target] || !contains(@"Encrypted bookmarks") ||
        !button(@"reviewChrome") || [review isEqual:button(@"reviewChrome").title]) return NO;
    picker=(id)button(@"chromeProfile");
    [picker selectItemWithTitle:@"Profile 2"];
    return [picker sendAction:picker.action to:picker.target] && !contains(@"Encrypted bookmarks") &&
        [review isEqual:button(@"reviewChrome").title];
}

static NSString *nextCheck(void) {
    static int ticks;
    if (++ticks>160) return [NSString stringWithFormat:@"Timed out at welcome step %d",step];
    if (NSApp.active || panel.visible) return @"Background test showed a window";
    NSArray<id<BrowsyWindow>> *windows=NSApp.appleScriptWindows;
    id<BrowsyWindow> win=windows.firstObject;
    if (windows.count>1 || win.tabs.count>1) return @"Import opened another window or tab";
    if (!originalTab) {
        if (![win.activeTab.URL containsString:@"newtab"] || win.activeTab.loading.boolValue) return nil;
        originalTab=win.activeTab.uniqueID;
    }
    if (![win.activeTab.uniqueID isEqual:originalTab] || ![win.activeTab.URL containsString:@"newtab"])
        return @"Import replaced the current tab";
    if (step<=Stale && [NSFileManager.defaultManager fileExistsAtPath:sidebar])
        return @"A preview or cancellation wrote the sidebar";
    if (step==Choose || step==Reopen || step==Restored) {
        panel=[[BrowsyWelcomePanel alloc] initWithSources:BrowsyImportSources.discover
            windowID:@(win.uniqueID.longLongValue) firstRun:NO];
        if (!panel || panel.visible || !button(@"importFile") || !button(@"importMore"))
            return @"Expected an invisible panel with manual import options";
    }
    if (step==Done || step==Restored) {
        if (step==Restored && (button(@"reviewArc") || button(@"reviewChrome")))
            return @"Restart offered removed sources";
        for (NSString *page in @[@"brief",@"reading",@"notes",@"build",@"manual",@"guide",@"roadmap"]) {
            if (!saved(page)) return [@"Missing saved page " stringByAppendingString:page];
        }
        if (saved(@"ignored")) return @"Imported a page outside the chosen scope";
        if (step==Done) return @"PASS";
        // A first Chrome bookmark file appears after the chooser opens.
        NSURL *profile=[sources URLByAppendingPathComponent:@"Chrome/Default"];
        NSURL *bookmarks=[profile URLByAppendingPathComponent:@"Bookmarks"];
        if (!button(@"refreshSources") || ![NSFileManager.defaultManager createDirectoryAtURL:profile
            withIntermediateDirectories:YES attributes:nil error:nil] ||
            ![@"{\"roots\":{}}" writeToURL:bookmarks atomically:YES encoding:NSUTF8StringEncoding error:nil])
            return @"Could not prepare a newly available Chrome profile";
        [button(@"refreshSources") performClick:nil];
        step=Refreshed;
        return nil;
    }
    if (step==Refreshed) {
        if (!button(@"refreshSources")) return nil;
        if (!button(@"reviewChrome") || button(@"reviewArc") || button(@"chromeProfile"))
            return @"Refresh did not discover a single new Chrome profile";
        step=MarkdownPreview;
        return chooseFile(NO)?nil:@"Missing Arc file action";
    }
    if (step==InvalidHTML) {
        if (!button(@"importBack")) return nil;
        if (button(@"importConfirm") || !contains(@"No pages added")) return @"Accepted an empty file";
        step=HTMLPreview;
        return chooseFile(YES)?nil:@"No retry from a failed preview";
    }
    if (step==StoreAdded) {
        if (!button(@"importBack")) return nil;
        if (button(@"importConfirm") || !contains(@"No pages added")) return @"Offered a partial Chrome review";
        [button(@"importBack") performClick:nil];
        NSPopUpButton *picker=(id)button(@"chromeProfile");
        if (![picker.titleOfSelectedItem isEqual:@"Profile 2"] || button(@"includeArcBookmarks").state!=NSControlStateValueOff)
            return @"Lost profile or selection when refreshing after a failed read";
        [button(@"reviewChrome") performClick:nil];
        step=CancelChrome;
        return nil;
    }
    if (step==Choose || step==Reopen) {
        if (!chooseProfile()) return @"Incorrect Chrome profiles or export option";
        NSButton *include=button(@"includeArcBookmarks");
        if (include.state!=NSControlStateValueOn || !button(@"reviewArc"))
            return @"Missing Arc sidebar or bookmarks";
        if (step==Choose) [include performClick:nil];
        else if (saved(@"brief") || saved(@"build")) return @"Canceled changes reached the live sidebar";
        [button(@"reviewArc") performClick:nil];
        step++;
        return nil;
    }

    // The same panel briefly contains the progress view while a worker reads.
    if (!button(@"importConfirm")) return button(@"importFile")?@"Unexpected preview error":nil;
    NSTextField *counts=(id)findView(panel.contentView,@"importCounts",NO);
    if (!button(@"importBack") || !button(@"importCancel") || !counts) return @"Incomplete review controls";
    if (step==MarkdownPreview || step==HTMLPreview) {
        BOOL chrome=step==HTMLPreview;
        if (counts.stringValue.integerValue!=1 || !contains(chrome?@"From Chrome":@"From Arc") ||
            !contains(chrome?@"Travel plans":@"Sketchbook") || saved(@"export"))
            return @"File preview changed the sidebar or opened the wrong export";
        [button(chrome?@"importCancel":@"importBack") performClick:nil];
        if (chrome) return @"RESTORED";
        step=InvalidHTML;
        return chooseFile(YES)?nil:@"Missing Chrome file action";
    }
    if (step==CancelChrome || step==SaveChrome) {
        if (counts.stringValue.integerValue!=4 || !contains(@"Profile 2") || !contains(@"Build") || !contains(@"Manual") ||
            !contains(@"Guide") || contains(@"Roadmap") || !contains(@"And 1 more") ||
            contains(@"Repeat") || !contains(@"Skipping 2")) return @"Incorrect combined Chrome preview";
        if (step==CancelChrome) {
            [button(@"importCancel") performClick:nil];
            panel=nil;
        } else {
            [button(@"importConfirm") performClick:nil];
            if (!button(@"importHistory") || !button(@"importMore") || !button(@"importDone"))
                return @"Missing Chrome completion actions";
            [button(@"importDone") performClick:nil];
        }
    } else if (step==SidebarOnly) {
        if (counts.stringValue.integerValue!=1 || !contains(@"Brief") || contains(@"Reading") || contains(@"Team notes"))
            return @"Arc included unchecked bookmarks";
        [button(@"importBack") performClick:nil];
        NSPopUpButton *picker=(id)button(@"chromeProfile");
        if (![picker.titleOfSelectedItem isEqual:@"Profile 2"] || !button(@"includeArcBookmarks") ||
            button(@"includeArcBookmarks").state!=NSControlStateValueOff) return @"Back lost source choices";
        NSURL *profile=[sources URLByAppendingPathComponent:@"Chrome/Profile 2"];
        if (![NSFileManager.defaultManager moveItemAtURL:[profile URLByAppendingPathComponent:@"Pending"]
            toURL:[profile URLByAppendingPathComponent:@"AccountBookmarks"] error:nil])
            return @"Could not add an account bookmark file after discovery";
        [button(@"reviewChrome") performClick:nil];
    } else {
        if (counts.stringValue.integerValue!=3 || !contains(@"Brief") || !contains(@"Reading") || !contains(@"Team notes"))
            return @"Incorrect Arc preview with both bookmark profiles";
        if (step==Stale) {
            BrowsyEdit(@{@"op":@"add",@"parent":@0,@"name":@"Added while reviewing"});
            NSData *before=[NSData dataWithContentsOfFile:sidebar];
            [button(@"importConfirm") performClick:nil];
            if (![before isEqual:[NSData dataWithContentsOfFile:sidebar]] || saved(@"brief") ||
                !contains(@"sidebar changed") || button(@"importConfirm") || !button(@"importBack"))
                return @"A stale preview failed to protect the newer sidebar edit";
            [button(@"importBack") performClick:nil];
            [button(@"reviewArc") performClick:nil];
        } else {
            [button(@"importConfirm") performClick:nil];
            if (!saved(@"brief") || !saved(@"reading") || button(@"importHistory") ||
                !button(@"importMore") || !button(@"importAgain")) return @"Arc import did not finish correctly";
            [button(@"importAgain") performClick:nil];
            [button(@"reviewChrome") performClick:nil];
        }
    }
    step++;
    return nil;
}

static void pollWelcome(void) {
    NSString *message=nextCheck();
    if (message) {
        panel=nil;
        if (![message writeToFile:result atomically:YES encoding:NSUTF8StringEncoding error:nil]) exit(2);
    } else dispatch_after(dispatch_time(DISPATCH_TIME_NOW,40*NSEC_PER_MSEC),dispatch_get_main_queue(),^{pollWelcome();});
}

void BrowsyRunNativeTests(int count,const char **args) {
    if (!getenv("HOME") || count<2 || strncmp(args[1],"--user-data-dir=/",17)) exit(2);
    NSString *root=@(args[1]+16);
    if (![root.lastPathComponent hasPrefix:@"browsy-agent."] || ![root isEqual:@(getenv("HOME"))]) exit(2);
    NSURL *directory=fixtureRoot([NSURL fileURLWithPath:root isDirectory:YES]);
    sources=[directory URLByAppendingPathComponent:@"Sources" isDirectory:YES];
    result=[root stringByAppendingPathComponent:@"welcome-result"];
    sidebar=[root stringByAppendingPathComponent:@"Sidebar.json"];
    if ([NSFileManager.defaultManager fileExistsAtPath:[root stringByAppendingPathComponent:@"welcome-restart"]])
        step=Restored;
    [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidFinishLaunchingNotification
        object:nil queue:nil usingBlock:^(NSNotification *note){ dispatch_async(dispatch_get_main_queue(),^{pollWelcome();}); }];
}
