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
static enum { Choose, SidebarOnly, StoreAdded, CancelChrome, Reopen, Stale, SaveArc, SaveChrome, Collapsed, Done, Restored,
    Refreshed, LocalFailure, LocalHTML, MarkdownPreview, InvalidHTML, HTMLPreview, AddedEncrypted, InvalidProfileHTML, ProfileHTML, GenericHTML,
    ArcHTML, SaveArcHTML, RevealArcHTML, FinishArcHTML, BackupPreview, BackupRefresh, ReviewHistory, ChooseHistory,
    StartGuide, ReviewGuide, CompleteGuide } step;

NSURL *BrowsyLocalSource(BOOL chrome) {
    return [sources URLByAppendingPathComponent:chrome?@"Chrome":@"Arc/StorableSidebar.json" isDirectory:chrome];
}
NSURL *BrowsySelectExport(NSOpenPanel *picker) {
    if (picker.allowsMultipleSelection || picker.canChooseDirectories || ![picker.prompt isEqual:@"Review"]) return nil;
    NSString *name=nil;
    if (step==MarkdownPreview && [picker.title isEqual:@"Import Arc tabs and folders"]) name=@"Arc.md";
    if ((step==ArcHTML || step==SaveArcHTML) && [picker.title isEqual:@"Import Arc tabs and folders"])
        name=@"Bookmarks.html";
    if ([picker.title isEqual:@"Import Chrome bookmarks"]) {
        if (step==InvalidHTML || step==InvalidProfileHTML) name=@"Empty.html";
        if (step==LocalHTML || step==HTMLPreview || step==ProfileHTML || step==GenericHTML) name=@"Bookmarks.html";
    }
    return name?[sources.URLByDeletingLastPathComponent URLByAppendingPathComponent:name]:nil;
}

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

static BrowsyRail *visibleRail(id<BrowsyWindow> win) {
    for (NSView *view in win.nativeHandle.contentView.subviews) {
        if ([view isKindOfClass:BrowsyRail.class] && !view.hidden) return (BrowsyRail *)view;
    }
    return nil;
}

static BOOL rowVisible(BrowsyRail *rail,NSString *title) {
    for (NSButton *row in [rail valueForKey:@"buttons"]) {
        if (![row.title isEqual:title] || row.hidden) continue;
        NSScrollView *scroll=[rail valueForKey:@"scroll"];
        return row.superview==scroll.documentView && NSContainsRect(scroll.documentVisibleRect,row.frame);
    }
    return NO;
}

// The caller gives every launch its own generated input. Exercise native
// failure and recovery at the combined size limit, including existing pins.
static NSString *capacityCase;
static NSString *checkCapacity(id<BrowsyWindow> win) {
    BOOL arc=[capacityCase isEqual:@"arc"], chrome=[capacityCase isEqual:@"chrome"];
    if ([capacityCase isEqual:@"restore"]) {
        return saved(@"arc/0/0") && saved(@"arc/44/99") && saved(@"chrome/0/0") &&
            saved(@"chrome/49/99") && saved(@"last/0")?@"RESTORED":@"Missing saved pages";
    }
    if (!panel) {
        panel=[[BrowsyWelcomePanel alloc] initWithSources:BrowsyImportSources.discover
            windowID:@(win.uniqueID.longLongValue) firstRun:YES];
        NSButton *review=button(arc?@"reviewArc":@"reviewChrome");
        if (!review) return @"Missing generated source";
        [review performClick:nil];
        return nil;
    }
    if (contains(@"No pages added")) {
        BOOL full=[capacityCase isEqual:@"overflow"], duplicate=[capacityCase isEqual:@"repeat"];
        if ((!full && !duplicate) || !contains(full?@"The sidebar is full":@"No new web links") ||
            !button(@"importBack") || button(@"importConfirm") || !button(@"retryHTML"))
            return @"Wrong recovery for a full or repeated import";
        [button(@"importBack") performClick:nil];
        if (!button(@"reviewChrome")) return @"Could not return to the profile";
        return full?@"FULL":@"REPEAT";
    }
    if (!button(@"importConfirm")) return nil;
    NSInteger expected=arc?4500:chrome?5000:capacityCase.integerValue;
    NSTextField *counts=(id)findView(panel.contentView,@"importCounts",NO);
    if (!expected || counts.stringValue.integerValue!=expected || !contains(arc?@"From Arc":@"From Chrome · Profile 2"))
        return [NSString stringWithFormat:@"Wrong preview for %@ (%@)",capacityCase,counts.stringValue];
    if (chrome && !contains(@"Skipping 50 duplicate")) return @"Account duplicates";
    NSString *first=arc?@"arc/0/0":chrome?@"chrome/0/0":@"last/0";
    if (saved(first))
        return @"A preview saved a page";
    [button(@"importConfirm") performClick:nil];
    BOOL offersHistory=button(@"importHistory")!=nil;
    if (!saved(first) || !button(@"importDone") || !button(@"importAgain") || offersHistory!=(!arc))
        return @"Incomplete large import";
    [button(@"importDone") performClick:nil];
    return @"SAVED";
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
    if (capacityCase) return checkCapacity(win);
    if (step<=Stale && [NSFileManager.defaultManager fileExistsAtPath:sidebar])
        return @"A preview or cancellation wrote the sidebar";
    if (step==StartGuide || step==ReviewGuide || step==ReviewHistory) {
        panel=[[BrowsyWelcomePanel alloc] initWithSources:BrowsyImportSources.discover
            windowID:@(win.uniqueID.longLongValue) firstRun:YES];
        NSButton *chrome=button(@"reviewChrome"), *arc=button(@"reviewArc");
        if ((chrome!=nil)==(arc!=nil) || button(@"importHistory") || (step==ReviewHistory && !chrome))
            return @"Expected one browser at first launch";
        if (step==StartGuide) {
            if (![button(@"importMore").title isEqual:@"Passwords & Cookies…"]) return @"Missing credentials action";
            [button(@"importMore") performClick:nil];
            return @"GUIDE";
        }
        [(chrome ?: arc) performClick:nil];
        step=step==ReviewHistory ? ChooseHistory : CompleteGuide;
        return nil;
    }
    if (step==Choose || step==Reopen || step==Restored || (step==SaveArcHTML && !panel)) {
        panel=[[BrowsyWelcomePanel alloc] initWithSources:BrowsyImportSources.discover
            windowID:@(win.uniqueID.longLongValue) firstRun:NO];
        if (!panel || panel.visible || !button(@"importFile") || !button(@"importMore"))
            return @"Expected an invisible panel with manual import options";
        if (step==SaveArcHTML) return chooseFile(NO)?nil:@"Missing Arc export action";
    }
    if (step==RevealArcHTML) {
        if (!button(@"importDone") || button(@"importHistory") || !contains(@"From Arc › Bookmarks"))
            return @"Missed the Arc bookmark destination after saving";
        [button(@"importDone") performClick:nil];
        step=FinishArcHTML;
        return nil;
    }
    if (step==FinishArcHTML) {
        BrowsyRail *rail=visibleRail(win);
        if (!rail || !rowVisible(rail,@"Bookmarks") || !rowVisible(rail,@"Travel plans")) return nil;
        return saved(@"export")?@"ARC HTML":@"HTML page missing after import";
    }
    if (step==Collapsed) {
        if (visibleRail(win)) return nil;
        if (![button(@"importDone").title isEqual:@"Show in Sidebar"]) return @"Missing sidebar action";
        [button(@"importDone") performClick:nil];
        step=Done;
        return nil;
    }
    if (step==Done || step==Restored) {
        BrowsyRail *rail=visibleRail(win);
        if (step==Done && (!rail || !rowVisible(rail,@"From Chrome · Profile 2") || !rowVisible(rail,@"Projects"))) return nil;
        if (rowVisible(rail,@"Build") || rowVisible(rail,@"Lab")) return @"Revealed an unrelated folder or a nested link";
        if (step==Restored && (button(@"reviewArc") || button(@"reviewChrome")))
            return @"Restart offered removed sources";
        for (NSString *page in @[@"brief",@"reading",@"notes",@"build",@"manual",@"guide",@"roadmap"]) {
            if (!saved(page)) return [@"Missing saved page " stringByAppendingString:page];
        }
        if (saved(@"ignored")) return @"Imported a page outside the chosen scope";
        if (step==Done) return @"PASS";
        // A truncated Chrome store appears after the chooser opens.
        NSURL *profile=[sources URLByAppendingPathComponent:@"Chrome/Profile 3"];
        NSURL *bookmarks=[profile URLByAppendingPathComponent:@"Bookmarks"];
        if (!button(@"refreshSources") || ![NSFileManager.defaultManager createDirectoryAtURL:profile
            withIntermediateDirectories:YES attributes:nil error:nil] ||
            ![@"{\"roots\":" writeToURL:bookmarks atomically:YES encoding:NSUTF8StringEncoding error:nil])
            return @"Could not prepare a newly available Chrome profile";
        [button(@"refreshSources") performClick:nil];
        step=Refreshed;
        return nil;
    }
    if (step==AddedEncrypted) {
        if (!button(@"refreshSources")) return nil;
        NSPopUpButton *picker=(id)button(@"chromeProfile");
        [picker selectItemWithTitle:@"Profile 11"];
        if (![picker sendAction:picker.action to:picker.target] || ![button(@"reviewChrome").title isEqual:@"Use HTML…"])
            return @"No export fallback for the new encrypted profile";
        step=InvalidProfileHTML;
        [button(@"reviewChrome") performClick:nil];
        return nil;
    }
    if (step==InvalidProfileHTML) {
        if (!button(@"retryHTML")) return nil;
        if (button(@"importFile") || button(@"importConfirm") || !contains(@"Profile 11") || !contains(@"No pages added"))
            return @"A failed encrypted export lost its profile or offered the generic file picker";
        step=ProfileHTML;
        [button(@"retryHTML") performClick:nil];
        return nil;
    }
    if (step==Refreshed) {
        if (!button(@"refreshSources")) return nil;
        if (!button(@"reviewChrome") || button(@"reviewArc") || button(@"chromeProfile"))
            return @"Refresh did not discover a single new Chrome profile";
        step=LocalFailure;
        [button(@"reviewChrome") performClick:nil];
        return nil;
    }
    if (step==LocalFailure) {
        if (!button(@"importBack")) return nil;
        if (!button(@"retryHTML") || button(@"importFile") || button(@"importConfirm") || !contains(@"Profile 3"))
            return @"A malformed local store lost its Chrome profile on retry";
        // Cancel the first file dialog and try again.
        [button(@"retryHTML") performClick:nil];
        if (!button(@"retryHTML") || !contains(@"Profile 3")) return @"Canceled HTML picker lost the profile";
        step=LocalHTML;
        [button(@"retryHTML") performClick:nil];
        return nil;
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
        if (!button(@"retryHTML") || !contains(@"Profile 2")) return @"A changed local store lost its HTML fallback";
        [button(@"importBack") performClick:nil];
        NSPopUpButton *picker=(id)button(@"chromeProfile");
        if (![picker.titleOfSelectedItem isEqual:@"Profile 2"] || button(@"includeArcBookmarks").state!=NSControlStateValueOff)
            return @"Lost profile or selection when refreshing after a failed read";
        [button(@"reviewChrome") performClick:nil];
        step=CancelChrome;
        return nil;
    }
    if (step==BackupRefresh) {
        if (!button(@"refreshSources")) return nil;
        NSPopUpButton *picker=(id)button(@"arcSidebar");
        if (picker.indexOfSelectedItem!=2 || button(@"includeArcBookmarks"))
            return @"Back or refresh forgot the chosen backup";
        [picker selectItemAtIndex:0];
        if (![picker sendAction:picker.action to:picker.target] || !button(@"includeArcBookmarks"))
            return @"Switching to the current sidebar lost the profile controls";
        [button(@"includeArcBookmarks") performClick:nil];
        step=SidebarOnly;
        [button(@"reviewArc") performClick:nil];
        return nil;
    }
    if (step==Choose || step==Reopen) {
        if (!chooseProfile()) return @"Incorrect Chrome profiles or export option";
        NSButton *include=button(@"includeArcBookmarks");
        if (include.state!=NSControlStateValueOn || !button(@"reviewArc"))
            return @"Missing Arc sidebar or bookmarks";
        if (step==Choose) {
            NSPopUpButton *picker=(id)button(@"arcSidebar");
            if (!picker || picker.numberOfItems!=3 || picker.indexOfSelectedItem!=0 ||
                ![picker.titleOfSelectedItem isEqual:@"Current sidebar"] ||
                ![[picker itemAtIndex:1].title containsString:@"2026-02-01"] ||
                ![[picker itemAtIndex:2].title containsString:@"2026-01-01"])
                return @"Expected current first, then newest to oldest backups";
            [picker selectItemAtIndex:2];
            if (![picker sendAction:picker.action to:picker.target] || button(@"includeArcBookmarks") ||
                !contains(@"Only this backup")) return @"The backup offered separate profile files";
            step=BackupPreview;
            [button(@"reviewArc") performClick:nil];
            return nil;
        }
        if (saved(@"brief") || saved(@"build")) return @"Canceled changes reached the live sidebar";
        [button(@"reviewArc") performClick:nil];
        step++;
        return nil;
    }

    // The same panel briefly contains the progress view while a worker reads.
    if (!button(@"importConfirm")) return button(@"importFile")?@"Unexpected preview error":nil;
    NSTextField *counts=(id)findView(panel.contentView,@"importCounts",NO);
    if (!button(@"importBack") || !button(@"importCancel") || !counts) return @"Incomplete review controls";
    if (step==CompleteGuide) {
        [button(@"importConfirm") performClick:nil];
        if (![button(@"importMore").title isEqual:@"See How"]) return @"Missing credentials after import";
        [button(@"importMore") performClick:nil];
        return @"GUIDE";
    }
    if (step==ChooseHistory) {
        if (counts.stringValue.integerValue!=1 || !contains(@"Fixture bookmark") || !contains(@"From Chrome"))
            return @"Expected the single generated Chrome bookmark";
        [button(@"importConfirm") performClick:nil];
        if (!button(@"importHistory") || !contains(@"Browsing history")) return @"Missing history action";
        [button(@"importHistory") performClick:nil];
        return @"HISTORY";
    }
    if (step==BackupPreview) {
        if (counts.stringValue.integerValue!=1 || !contains(@"Older snapshot") || !contains(@"2026-01-01") ||
            contains(@"Newer snapshot") || contains(@"Reading") || contains(@"Brief") || saved(@"brief"))
            return @"Preview did not isolate the selected backup";
        [button(@"importBack") performClick:nil];
        if (!button(@"refreshSources")) return @"Missing backup refresh";
        [button(@"refreshSources") performClick:nil];
        step=BackupRefresh;
        return nil;
    }
    if (step==ArcHTML || step==SaveArcHTML) {
        if (counts.stringValue.integerValue!=1 || !contains(@"Travel plans") || !contains(@"From Arc › Bookmarks") ||
            contains(@"From Chrome") || saved(@"export")) return @"Arc HTML preview used the wrong folder";
        if (step==ArcHTML) {
            [button(@"importCancel") performClick:nil];
            return @"RESTORED";
        }
        [button(@"importConfirm") performClick:nil];
        step=RevealArcHTML;
        return nil;
    }
    if (step==LocalHTML) {
        if (!contains(@"Travel plans") || !contains(@"From Chrome · Profile 3") || saved(@"export"))
            return @"A local Chrome retry preview used the wrong destination";
        [button(@"importBack") performClick:nil];
        step=MarkdownPreview;
        return chooseFile(NO)?nil:@"Missing Arc file action";
    }
    if (step==ProfileHTML || step==GenericHTML) {
        if (!contains(@"Travel plans") || !contains(@"From Chrome") || saved(@"export") ||
            (contains(@"From Chrome · Profile 11")!=(step==ProfileHTML)))
            return @"The profile-specific export and generic file picker shared a destination";
        [button(@"importBack") performClick:nil];
        if (step==GenericHTML) {
            step=ArcHTML;
            return chooseFile(NO)?nil:@"Missing a separate Arc HTML file action";
        }
        step=GenericHTML;
        return chooseFile(YES)?nil:@"No file action after the profile-specific preview";
    }
    if (step==MarkdownPreview || step==HTMLPreview) {
        BOOL chrome=step==HTMLPreview;
        if (counts.stringValue.integerValue!=1 || !contains(chrome?@"From Chrome":@"From Arc") ||
            !contains(chrome?@"Travel plans":@"Sketchbook") || saved(@"export"))
            return @"File preview changed the sidebar or opened the wrong export";
        [button(@"importBack") performClick:nil];
        if (chrome) {
            NSURL *numbered=[sources URLByAppendingPathComponent:@"Chrome/Profile 11"];
            if (![NSFileManager.defaultManager createDirectoryAtURL:numbered
                    withIntermediateDirectories:YES attributes:nil error:nil] ||
                ![@"fixture" writeToURL:[numbered URLByAppendingPathComponent:@"EncryptedBookmarks2"]
                    atomically:YES encoding:NSUTF8StringEncoding error:nil])
                return @"Could not prepare a numbered encrypted profile";
            step=AddedEncrypted;
            [button(@"refreshSources") performClick:nil];
            return nil;
        }
        step=InvalidHTML;
        return chooseFile(YES)?nil:@"Missing Chrome file action";
    }
    if (step==CancelChrome || step==SaveChrome) {
        if (counts.stringValue.integerValue!=4 || !contains(@"From Chrome · Profile 2") || !contains(@"Build") || !contains(@"Manual") ||
            !contains(@"Guide") || contains(@"Roadmap") || !contains(@"And 1 more") ||
            contains(@"Repeat") || !contains(@"Skipping 2")) return @"Incorrect combined Chrome preview";
        if (step==CancelChrome) {
            [button(@"importCancel") performClick:nil];
            panel=nil;
        } else {
            [button(@"importConfirm") performClick:nil];
            if (!contains(@"From Chrome · Profile 2") || !button(@"importHistory") || !button(@"importMore") || !button(@"importDone"))
                return @"Missing Chrome completion actions";
            if (!visibleRail(win))
                return @"Test needs an expanded sidebar with the import below the fold";
            BrowsyToggleSidebar(@(win.uniqueID.longLongValue));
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
            // Force the imported root below the retained rows of the virtual list.
            for (int i=0;i<48;i++)
                BrowsyEdit(@{@"op":@"add",@"parent":@0,@"name":[NSString stringWithFormat:@"Workspace %d",i]});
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
    if ([NSFileManager.defaultManager fileExistsAtPath:[root stringByAppendingPathComponent:@"welcome-arc-html"]])
        step=SaveArcHTML;
    if ([NSFileManager.defaultManager fileExistsAtPath:[root stringByAppendingPathComponent:@"welcome-history"]]) {
        // Chromium's history chooser reads this same synthetic profile.
        sources=[directory URLByAppendingPathComponent:@"Library/Application Support/Google" isDirectory:YES];
        step=ReviewHistory;
    }
    capacityCase=[NSString stringWithContentsOfFile:[root stringByAppendingPathComponent:@"welcome-capacity"]
        encoding:NSUTF8StringEncoding error:nil];
    NSString *guide=[NSString stringWithContentsOfFile:[root stringByAppendingPathComponent:@"welcome-guide"]
        encoding:NSUTF8StringEncoding error:nil];
    if ([guide isEqual:@"before"]) step=StartGuide;
    if ([guide isEqual:@"after"]) step=ReviewGuide;
    [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidFinishLaunchingNotification
        object:nil queue:nil usingBlock:^(NSNotification *note){ dispatch_async(dispatch_get_main_queue(),^{pollWelcome();}); }];
}
