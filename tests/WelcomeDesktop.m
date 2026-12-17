// App-local controls and view caches only. Never link into either shipping bundle.
#if !defined(BROWSY_VERIFY_STARTUP) || !defined(BROWSY_ARC_FIXTURE) || defined(BROWSY_BACKGROUND) || defined(BROWSY_TEST_BUILD) || !defined(__arm64__)
#error Requires a disposable Apple silicon desktop
#endif
#import "Welcome.h"
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#include <crt_externs.h>
#include <sys/stat.h>
#include <sys/sysctl.h>
#include <unistd.h>

static char *realHome;
static NSString *home, *sidebar, *incoming;
static enum {
    Offer, Skipped, Restart, Reopened, ArcPreview, Returned, ChromePreview, Imported,
    GuideOpened, IncomingLink, NoSources, OnlyArc, ArcGuide, OnlyChrome, Encrypted, ChromeGuide,
    BackupOnly, BackupReview, ProtectedArc, ProtectedReview,
    Migrate, ReviewArc, SavedArc, SelectChrome, ReviewChrome, SavedChrome, Revealed, MigratedRestart
} step;

static BOOL restarting(void) {
    return step==Restart || step==MigratedRestart;
}

static void expect(BOOL ok,const char *reason) {
    if (!ok) {
        fprintf(stderr,"Welcome test, step %d: %s\n",step,reason);
        exit(2);
    }
}

static BOOL matches(const char *key,const char *value) {
    return getenv(key) && !strcmp(getenv(key),value);
}

// Run before the Rust bootstrap can inspect a profile. Keep Cocoa out of
// this guard and restrict even a direct launch to our private test bundle.
void BrowsyUseTestHome(void) {
    const char *user=getenv("HOME"), *temp=getenv("BROWSY_TEST_HOME"), *runner=getenv("RUNNER_TEMP");
    char prefix[PATH_MAX],binary[PATH_MAX],version[64];
    size_t size=sizeof version;
    expect(matches("GITHUB_ACTIONS","true") && matches("RUNNER_ENVIRONMENT","github-hosted") &&
        matches("RUNNER_OS","macOS") && matches("RUNNER_ARCH","ARM64") && runner && runner[0]=='/' &&
        user && user[0]=='/' && temp && !sysctlbyname("kern.osproductversion",version,&size,NULL,0) &&
        !strncmp(version,"15.",3),"expected a hosted macOS 15 runner");
    int n=snprintf(prefix,sizeof prefix,"%s/Library/Application Support/.browsy-welcome.",user);
    struct stat info;
    expect(n>0 && n<PATH_MAX && !strncmp(temp,prefix,n) && strlen(temp+n)==8 && !strchr(temp+n,'/') &&
        !lstat(temp,&info) && S_ISDIR(info.st_mode) && info.st_uid==getuid() && !(info.st_mode&077),
        "invalid temporary home");
    if (matches("BROWSY_WELCOME_PHASE","restart")) step=Restart;
    else if (matches("BROWSY_WELCOME_PHASE","only-arc")) step=OnlyArc;
    else if (matches("BROWSY_WELCOME_PHASE","only-chrome")) step=OnlyChrome;
    else if (matches("BROWSY_WELCOME_PHASE","empty")) step=NoSources;
    else if (matches("BROWSY_WELCOME_PHASE","backup-only")) step=BackupOnly;
    else if (matches("BROWSY_WELCOME_PHASE","protected-arc")) step=ProtectedArc;
    else if (matches("BROWSY_WELCOME_PHASE","migrate")) step=Migrate;
    else if (matches("BROWSY_WELCOME_PHASE","migrated-restart")) step=MigratedRestart;
    else if (matches("BROWSY_WELCOME_PHASE","incoming")) step=IncomingLink;
    else expect(matches("BROWSY_WELCOME_PHASE","skip"),"unexpected launch phase");
    n=snprintf(binary,sizeof binary,"%s/Welcome.app/Contents/MacOS/Browsy",temp);
    expect(n>0 && n<PATH_MAX && !strcmp((*_NSGetArgv())[0],binary) &&
        *_NSGetArgc()==(step==IncomingLink?2:1) &&
        (step!=IncomingLink || !strncmp((*_NSGetArgv())[1],"file:///",8)),"unexpected launch");
    realHome=strdup(user);
    expect(realHome && !setenv("HOME",temp,1),"could not isolate HOME");
}

NSURL *BrowsyImportTestHome(void) {
    expect(home.length>0,"missing temporary home");
    return [NSURL fileURLWithPath:home isDirectory:YES];
}
static BOOL choseHTML;
NSURL *BrowsySelectExport(NSOpenPanel *panel) {
    expect(step==Encrypted && !choseHTML && [panel.title isEqual:@"Import Chrome bookmarks"] &&
        [panel.allowedContentTypes isEqual:@[UTTypeHTML]],"unexpected file picker");
    choseHTML=YES;
    return nil; // Cancel without ever presenting an open panel.
}

static NSButton *button(NSView *view,NSString *name) {
    if (view.hidden) return nil;
    if ([view.identifier isEqual:name]) {
        expect([view isKindOfClass:NSButton.class],"expected a button");
        return (NSButton *)view;
    }
    for (NSView *child in view.subviews) {
        NSButton *found=button(child,name);
        if (found) return found;
    }
    return nil;
}

static BOOL contains(NSView *view,NSString *value) {
    if (view.hidden) return NO;
    if ([view isKindOfClass:NSTextField.class] && [[(NSTextField *)view stringValue] containsString:value]) return YES;
    for (NSView *child in view.subviews) if (contains(child,value)) return YES;
    return NO;
}

static BOOL ready(NSWindow *panel,NSAppearanceName appearance) {
    if ([panel.appearance.name isEqual:appearance]) return YES;
    panel.appearance=[NSAppearance appearanceNamed:appearance];
    return NO;
}

static void snapshot(NSView *view,NSString *file) {
    [view layoutSubtreeIfNeeded];
    expect(NSWidth(view.bounds)>=400 && NSWidth(view.bounds)<=530 &&
        NSHeight(view.bounds)>140 && NSHeight(view.bounds)<=512,"unexpected panel size");
    NSBitmapImageRep *bitmap=[view bitmapImageRepForCachingDisplayInRect:view.bounds];
    expect(bitmap!=nil,"could not cache panel content");
    [view cacheDisplayInRect:view.bounds toBitmapImageRep:bitmap];
    // The stack is transparent. Include the panel's own backdrop without
    // requesting screen recording or inspecting surrounding windows.
    [view.effectiveAppearance performAsCurrentDrawingAppearance:^{
        [NSGraphicsContext saveGraphicsState];
        NSGraphicsContext.currentContext=[NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
        [NSColor.windowBackgroundColor setFill];
        NSRectFillUsingOperation(NSMakeRect(0,0,bitmap.pixelsWide,bitmap.pixelsHigh),NSCompositingOperationDestinationOver);
        [NSGraphicsContext restoreGraphicsState];
    }];
    NSData *png=[bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    NSString *folder=[@(getenv("RUNNER_TEMP")) stringByAppendingPathComponent:@"browsy-welcome"];
    expect([png writeToFile:[folder stringByAppendingPathComponent:file] atomically:YES],"could not save panel view");
}

static void finish(NSTimer *timer) {
    [timer invalidate];
    puts("PASS");
    fflush(stdout);
    [NSApp terminate:nil];
}

static BOOL revealedProfile(id<BrowsyWindow> win) {
    for (NSView *view in win.nativeHandle.contentView.subviews) {
        if (![view isKindOfClass:BrowsyRail.class] || view.hidden) continue;
        BOOL profile=NO,folder=NO;
        for (NSButton *row in [view valueForKey:@"buttons"]) {
            if (row.hidden || NSIsEmptyRect(row.visibleRect)) continue;
            if ([row.accessibilityLabel isEqual:@"From Chrome · Profile 2"]) profile=YES;
            if ([row.accessibilityLabel isEqual:@"Team"]) folder=YES;
        }
        return profile && folder;
    }
    return NO;
}

static void pollPanel(NSTimer *timer) {
    static int ticks, stable;
    static NSString *tabID, *original;
    static NSData *arcOnly;
    NSWindow *panel=nil;
    for (NSWindow *window in NSApp.windows) {
        if (!window.visible || ![window isKindOfClass:NSClassFromString(@"BrowsyWelcomePanel")]) continue;
        expect(!panel && [window isKindOfClass:NSPanel.class],"expected one welcome panel");
        panel=window;
    }
    if (restarting() || step==IncomingLink || step==NoSources) expect(!panel,"unexpected automatic offer");
    BOOL migrated=step>=SavedArc && step<=MigratedRestart;
    if (step!=Imported && step!=GuideOpened && !migrated)
        expect(![NSFileManager.defaultManager fileExistsAtPath:sidebar],"saved the sidebar before approval");
    NSArray<id<BrowsyWindow>> *windows=NSApp.appleScriptWindows;
    id<BrowsyWindow> win=windows.firstObject;
    if (++ticks>=200) {
        fprintf(stderr,"active=%d key=%d modal=%d sheet=%d panel=%d arc=%d chrome=%d tabs=%lu loaded=%d\n",
            NSApp.active,win.nativeHandle.keyWindow,NSApp.modalWindow!=nil,win.nativeHandle.attachedSheet!=nil,
            panel!=nil,button(panel.contentView,@"reviewArc").enabled,button(panel.contentView,@"reviewChrome").enabled,
            (unsigned long)win.tabs.count,!win.activeTab.loading.boolValue);
        expect(NO,"timed out waiting for the next control or page");
    }
    BOOL guide=step==GuideOpened || step==ArcGuide || step==ChromeGuide;
    expect(windows.count<=1 && win.tabs.count<=(guide?2u:1u),"created an extra tab or window");
    // A bare executable on the hosted runner can restart without becoming
    // active. A user invoking a menu would already have selected the app.
    if (!panel && (restarting() || step==Offer || step==OnlyArc || step==OnlyChrome ||
        step==BackupOnly || step==ProtectedArc || step==Migrate) && win.nativeHandle.visible &&
        (!NSApp.active || !win.nativeHandle.keyWindow)) {
        [NSApp activate];
        [win.nativeHandle makeKeyAndOrderFront:nil];
        return;
    }
    if (!win.nativeHandle.visible || !win.tabs.count || win.activeTab.loading.boolValue) return;
    id<BrowsyTab> first=win.tabs.firstObject;
    if (!tabID) {
        if (step==IncomingLink ? ![first.URL isEqual:incoming] : ![first.URL containsString:@"newtab"]) return;
        tabID=first.uniqueID;
        original=first.URL;
    }
    expect([first.uniqueID isEqual:tabID] && [first.URL isEqual:original],"replaced the original tab");
    NSView *body=panel.contentView;
    [body layoutSubtreeIfNeeded];
    NSButton *control=nil;
    switch (step) {
        case Migrate: {
            control=button(body,@"reviewArc");
            if (!control.enabled || !panel.keyWindow) return;
            NSPopUpButton *source=(id)button(body,@"arcSidebar");
            expect(contains(body,@"Welcome to Browsy") && [source.titleOfSelectedItem isEqual:@"Current sidebar"] &&
                button(body,@"includeArcBookmarks").state==NSControlStateValueOn,"wrong first-run Arc selection");
            expect([source.accessibilityLabel isEqual:@"Arc sidebar"] &&
                [control.accessibilityLabel isEqual:@"Review Arc tabs and folders"],"missing Arc control labels");
            // Exercise the real button's accessibility action inside this app.
            step=ReviewArc;
            expect([control accessibilityPerformPress],"could not review Arc through accessibility");
            return;
        }
        case ReviewArc: case ReviewChrome:
            control=button(body,@"importConfirm");
            if (!control.enabled) return;
            expect(panel.defaultButtonCell==control.cell && [control.keyEquivalent isEqual:@"\r"],
                "Import is not the default review action");
            if (step==ReviewArc) {
                expect(contains(body,@"From Arc") && contains(body,@"Notes") && contains(body,@"Reading") &&
                    !contains(body,@"Earlier notes"),"wrong Arc preview");
            } else {
                expect(contains(body,@"From Chrome · Profile 2") && contains(body,@"Team notes") &&
                    contains(body,@"Runbook"),"wrong numbered Chrome preview");
                expect([arcOnly isEqual:[NSData dataWithContentsOfFile:sidebar]],"Chrome preview changed the saved tree");
            }
            break;
        case SavedArc:
            control=button(body,@"importAgain");
            if (!control.enabled) return;
            arcOnly=[NSData dataWithContentsOfFile:sidebar];
            expect(arcOnly.length && contains(body,@"From Arc") && !button(body,@"importHistory"),"Arc did not save");
            break;
        case SelectChrome: {
            control=button(body,@"reviewChrome");
            if (!control.enabled) return;
            NSPopUpButton *profiles=(id)button(body,@"chromeProfile");
            expect([profiles.accessibilityLabel isEqual:@"Chrome profile"] &&
                [control.accessibilityLabel isEqual:@"Review Chrome bookmarks"],"missing Chrome control labels");
            [profiles selectItemWithTitle:@"Profile 2"];
            expect([profiles.titleOfSelectedItem isEqual:@"Profile 2"] &&
                [profiles sendAction:profiles.action to:profiles.target],"could not choose the second profile");
            break;
        }
        case SavedChrome:
            control=button(body,@"importDone");
            if (!control.enabled) return;
            expect(contains(body,@"From Chrome · Profile 2") && [control.title isEqual:@"Show in Sidebar"] &&
                panel.defaultButtonCell==control.cell,"wrong Chrome destination or sidebar action");
            break;
        case Revealed:
            if (!panel && revealedProfile(win)) finish(timer);
            return;
        case IncomingLink: case NoSources: case Restart: case MigratedRestart: {
            if (NSApp.modalWindow || win.nativeHandle.attachedSheet) return;
            if (++stable<20) return;
            if (step==MigratedRestart) {
                for (NSString *path in @[@"notes",@"reading",@"runbook"]) {
                    NSString *url=[@"https://example.invalid/" stringByAppendingString:path];
                    expect([BrowsyRequest(@{@"op":@"is_saved",@"url":url})[@"saved"] boolValue],
                        "missing imported page after restart without sources");
                }
            }
            if (step!=Restart) {finish(timer);return;}
            NSMenuItem *item=[NSApp.mainMenu.itemArray.firstObject.submenu itemWithTag:40014];
            NSEventModifierFlags flags=NSEventModifierFlagControl|NSEventModifierFlagCommand;
            NSEvent *shortcut=[NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint
                modifierFlags:flags timestamp:NSProcessInfo.processInfo.systemUptime
                windowNumber:win.nativeHandle.windowNumber context:nil characters:@"i"
                charactersIgnoringModifiers:@"i" isARepeat:NO keyCode:34];
            expect([item.target isKindOfClass:NSClassFromString(@"BrowsyMenu")] &&
                [item.keyEquivalent isEqual:@"i"] && item.keyEquivalentModifierMask==flags &&
                [item.target validateMenuItem:item] && [NSApp.mainMenu performKeyEquivalent:shortcut],
                "could not reopen from the application menu shortcut");
            step=Reopened;
            return;
        }
        case Offer: case Reopened: case Returned:
            if (!button(body,@"reviewArc").enabled || !button(body,@"reviewChrome").enabled) return;
            expect(!button(body,@"chromeProfile"),"requested a choice for a single Chrome profile");
            control=button(body,step==Offer?@"welcomeSkip":step==Reopened?@"reviewArc":@"reviewChrome");
            if (step==Offer && control.enabled) {
                if (!ready(panel,NSAppearanceNameAqua)) return;
                snapshot(body,@"welcome.png");
            }
            break;
        case Skipped:
            if (!panel && ++stable>=10) finish(timer);
            return;
        case ArcPreview: case ChromePreview:
            if (!button(body,@"importBack").enabled || !button(body,@"importConfirm").enabled) return;
            control=button(body,step==ArcPreview?@"importBack":@"importConfirm");
            if (!ready(panel,NSAppearanceNameDarkAqua)) return;
            if (step==ArcPreview) snapshot(body,@"arc.png");
            if (step==ChromePreview) {
                snapshot(body,@"preview.png");
                // Simulate a bookmark sync between review and approval. Only
                // the reviewed Chrome snapshot should appear in Sidebar.json.
                NSURL *support=[BrowsyImportTestHome() URLByAppendingPathComponent:@"Library/Application Support"];
                NSString *other=[support.path stringByAppendingPathComponent:@"Arc/User Data/Default/Bookmarks"];
                NSURL *file=[support URLByAppendingPathComponent:@"Google/Chrome/Default/Bookmarks"];
                expect([[NSData dataWithContentsOfFile:other] writeToURL:file atomically:YES],"fixture update failed");
            }
            break;
        case Imported:
            control=button(body,@"importMore");
            if (!button(body,@"importDone").enabled || !control.enabled) return;
            expect([NSFileManager.defaultManager fileExistsAtPath:sidebar],"success without a saved sidebar");
            if (!ready(panel,NSAppearanceNameAqua)) return;
            snapshot(body,@"success.png");
            break;
        case BackupOnly: case ProtectedArc: {
            if (!button(body,@"reviewArc").enabled || !ready(panel,NSAppearanceNameAqua)) return;
            NSPopUpButton *picker=(id)button(body,@"arcSidebar");
            expect(picker && !button(body,@"includeArcBookmarks"),"offered unauthorized profile files");
            if (step==BackupOnly) {
                expect(!button(body,@"reviewChrome") && picker.numberOfItems==1 &&
                    [picker.titleOfSelectedItem containsString:@"2026-12-01"],"wrong choice with only backups");
                snapshot(body,@"backup-only.png");
            } else {
                expect([picker.titleOfSelectedItem isEqual:@"Current sidebar"] &&
                    contains(body,@"Encrypted profile bookmarks stay in Arc"),"did not explain excluded profiles");
                NSPopUpButton *chrome=(id)button(body,@"chromeProfile");
                [chrome selectItemAtIndex:1];
                expect([chrome sendAction:chrome.action to:chrome.target],"could not switch profiles");
                body=panel.contentView;
                expect([button(body,@"reviewChrome").title isEqual:@"Use HTML…"],"missing Chrome export");
                snapshot(body,@"protected-arc.png");
            }
            control=button(body,@"reviewArc");
            break;
        }
        case BackupReview: case ProtectedReview:
            if (!button(body,@"importConfirm").enabled || !ready(panel,NSAppearanceNameDarkAqua)) return;
            expect(!contains(body,@"Reading") && contains(body,@"Sidebar only."),"read a neighboring bookmark");
            if (step==BackupReview) {
                expect(contains(body,@"2026-12-01") && contains(body,@"Earlier notes"),"review lost its snapshot");
                snapshot(body,@"backup-review.png");
            } else {
                expect(contains(body,@"Encrypted profile bookmarks stay in Arc") && !contains(body,@"Earlier notes"),
                    "wrong current sidebar review");
                snapshot(body,@"protected-review.png");
            }
            step=Skipped;
            [button(body,@"importCancel") performClick:nil];
            return;
        case OnlyArc:
            if (!button(body,@"reviewArc").enabled || !ready(panel,NSAppearanceNameAqua)) return;
            expect(!button(body,@"reviewChrome") && button(body,@"includeArcBookmarks"),"expected only Arc");
            snapshot(body,@"only-arc.png");
            control=button(body,@"importMore");
            break;
        case OnlyChrome: {
            if (!button(body,@"reviewChrome").enabled || !ready(panel,NSAppearanceNameDarkAqua)) return;
            NSPopUpButton *picker=(id)button(body,@"chromeProfile");
            expect(!button(body,@"reviewArc") && [picker.itemTitles isEqual:@[@"Default",@"Profile 2"]],
                "expected two Chrome profiles and no Arc");
            snapshot(body,@"only-chrome.png");
            [picker selectItemAtIndex:1];
            expect([picker sendAction:picker.action to:picker.target],"could not switch Chrome profiles");
            step=Encrypted;
            return;
        }
        case Encrypted:
            expect([button(body,@"reviewChrome").title isEqual:@"Use HTML…"],"missing encrypted profile fallback");
            snapshot(body,@"encrypted.png");
            [button(body,@"reviewChrome") performClick:nil];
            expect(choseHTML && panel.contentView==body,"canceling HTML selection lost the profile");
            control=button(body,@"importMore");
            break;
        case GuideOpened: case ArcGuide: case ChromeGuide:
            if (!panel && win.tabs.count==2 &&
                [win.activeTab.URL isEqual:[BrowsyImportURL stringByAppendingString:step==ArcGuide?@"#arc":@"#chrome"]])
                finish(timer);
            return;
    }
    if (!control.enabled) return;
    expect(!NSIsEmptyRect(control.visibleRect),"button outside the panel");
    step++;
    [control performClick:nil];
}

void BrowsyCheckStartup(int count,const char **args) {
    expect(realHome && !setenv("HOME",realHome,1),"could not restore HOME");
    free(realHome);
    home=@(getenv("BROWSY_TEST_HOME"));
    NSString *profile=[home stringByAppendingPathComponent:@"Library/Application Support/Browsy"];
    sidebar=[profile stringByAppendingPathComponent:@"Sidebar.json"];
    if (step==IncomingLink) {
        incoming=[NSURL fileURLWithPath:[home stringByAppendingPathComponent:@"incoming.html"]].absoluteString;
        expect(count>3 && [@(args[count-1]) isEqual:incoming],"expected only the generated incoming link");
    }
    NSString *product=[home.lastPathComponent stringByAppendingPathComponent:@"Library/Application Support/Browsy"];
    expect([NSBundle.mainBundle.bundleIdentifier isEqual:@"com.browsy.desktop.test.welcome"] &&
        [NSBundle.mainBundle.infoDictionary[@"CrProductDirName"] isEqual:product] &&
        count>2 && [@(args[1]) isEqual:[@"--user-data-dir=" stringByAppendingString:profile]] &&
        !strcmp(args[2],restarting()?"--no-first-run":"--no-startup-window"),"unexpected bundle or profile");
    [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidFinishLaunchingNotification
        object:nil queue:nil usingBlock:^(NSNotification *note) {
        expect(BrowsyIsFirstLaunch()==!restarting(),"incorrect first-launch state");
        [NSApp activate];
        [NSTimer scheduledTimerWithTimeInterval:0.1 repeats:YES block:^(NSTimer *timer){pollPanel(timer);}];
    }];
}
