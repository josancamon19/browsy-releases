// Compiled only in a temporary test bundle. Exercise the normal first-run
// code path, including macOS protected preferences, without a debug port.
#import "Browser.h"
#include <libproc.h>
#include <unistd.h>

static char *realHome;
static BOOL started;
static NSInteger attempts;
static NSString *settingsWindow;
static BOOL checkedSettings;

@interface BrowsyMenu : NSObject
- (void)configureApplicationMenu:(NSMenu *)menu;
- (void)about:(id)sender;
- (void)makeDefault:(id)sender;
- (BOOL)validateMenuItem:(NSMenuItem *)item;
+ (void)requestWebLinks:(void (^)(NSString *,void (^)(NSError *)))request
             completion:(void (^)(NSError *))done;
@end

static BOOL checkApplicationMenu(NSMenu *application) {
    NSMenuItem *about=[application itemWithTag:40018];
    BrowsyMenu *handler=about.target;
    if (![handler isKindOfClass:BrowsyMenu.class] || about.action!=@selector(about:) ||
        ![about.title containsString:@"Browsy"] ||
        ![[application itemWithTag:44003].title containsString:@"Browsy"] ||
        ![[application itemWithTag:34031].title containsString:@"Browsy"]) return NO;

    NSMenuItem *preferred=[application itemWithTitle:@"Make Browsy the Default Browser…"];
    if (!preferred.hidden || preferred.action!=@selector(makeDefault:) || preferred.target!=handler ||
        [handler validateMenuItem:preferred] || BrowsyIsDesktopSession()) return NO;
    // A fake responder is the only path this background build can exercise.
    for (NSInteger fail=0;fail<=2;fail++) {
        NSMutableArray *requests=[NSMutableArray array];
        NSError *denied=[NSError errorWithDomain:NSCocoaErrorDomain code:NSUserCancelledError userInfo:nil];
        __block NSInteger completions=0;
        __block NSError *result=nil;
        [BrowsyMenu requestWebLinks:^(NSString *scheme,void (^reply)(NSError *)) {
            [requests addObject:scheme];
            reply((NSInteger)requests.count==fail ? denied : nil);
        } completion:^(NSError *error) { completions++; result=error; }];
        NSArray *expected=fail==1 ? @[@"http"] : @[@"http",@"https"];
        if (completions!=1 || result!=(fail ? denied : nil) || ![requests isEqual:expected]) return NO;
    }
    // Exercise translated labels in a detached menu without invoking any action.
    NSMenu *menu=[NSMenu new];
    NSMenuItem *info=[menu addItemWithTitle:@"Información de Brave" action:@selector(orderFrontStandardAboutPanel:) keyEquivalent:@""];
    info.tag=about.tag;
    NSMenuItem *hide=[menu addItemWithTitle:@"Brave ausblenden" action:@selector(hide:) keyEquivalent:@"h"];
    NSMenuItem *quit=[menu addItemWithTitle:@"Quitter Brave" action:@selector(terminate:) keyEquivalent:@"q"];
    NSMenuItem *other=[menu addItemWithTitle:@"About Brave Rewards" action:@selector(showHelp:) keyEquivalent:@""];
    hide.target=quit.target=other.target=NSApp;
    [handler configureApplicationMenu:menu];
    return [info.title isEqual:@"Información de Browsy"] && info.action==about.action && info.target==handler &&
           [hide.title isEqual:@"Browsy ausblenden"] && hide.action==@selector(hide:) && hide.target==NSApp &&
           [hide.keyEquivalent isEqual:@"h"] && hide.keyEquivalentModifierMask==NSEventModifierFlagCommand &&
           [quit.title isEqual:@"Quitter Browsy"] && quit.action==@selector(terminate:) && quit.target==NSApp &&
           [quit.keyEquivalent isEqual:@"q"] && quit.keyEquivalentModifierMask==NSEventModifierFlagCommand &&
           [other.title isEqual:@"About Brave Rewards"] && other.action==@selector(showHelp:) && other.target==NSApp;
}

static BOOL hasExpectedLayout(id<BrowsyWindow> window) {
    BOOL collapsed=getenv("BROWSY_TEST_COLLAPSED")!=NULL;
    NSView *host=window.nativeHandle.contentView;
    CGFloat left=NSWidth(host.bounds);
    BrowsyRail *sidebar=nil;
    for (NSView *view in host.subviews) {
        if (view.hidden || NSIsEmptyRect(view.bounds)) continue;
        if ([view isKindOfClass:BrowsyRail.class]) sidebar=(BrowsyRail *)view;
        if ([view isKindOfClass:NSClassFromString(@"WebContentsViewCocoa")]) {
            left=MIN(left,NSMinX(view.frame));
        }
    }
    if (!host || left<=0 || left>=NSWidth(host.bounds)) return NO;
    if (collapsed) return !sidebar && left<115;
    const char *width=getenv("BROWSY_TEST_WIDTH");
    if (width && left!=atoi(width)+1) return NO;
    return sidebar && left>=115 && NSMaxX(sidebar.frame)==left-4 && NSMinX(sidebar.frame)==0;
}

void BrowsyUseTestHome(void) {
    // This is the first call after validating the background-only bundle.
    // Keep XPC workers out of the engine's early fork.
    struct proc_taskinfo info={0};
    if (proc_pidinfo(getpid(),PROC_PIDTASKINFO,0,&info,sizeof(info))!=sizeof(info) ||
        info.pti_threadnum!=1) {
        fprintf(stderr,"Expected single-threaded startup after the background check, got %d threads.\n",
                info.pti_threadnum);
        exit(2);
    }
    const char *home=getenv("HOME"), *temp=getenv("BROWSY_TEST_HOME");
    if (!home || !temp || !getenv("BROWSY_TEST_PAGE") || !getenv("BROWSY_TEST_TITLE")) exit(2);
    char prefix[PATH_MAX];
    snprintf(prefix,sizeof prefix,"%s/Library/Application Support/.browsy-initial.",home);
    if (strncmp(temp,prefix,strlen(prefix))!=0 || strchr(temp+strlen(prefix),'/')) exit(2);
    realHome=strdup(home);
    if (setenv("HOME",temp,1)) exit(2);
}

static void checkWindow(void) {
    NSArray<id<BrowsyWindow>> *windows=NSApp.appleScriptWindows;
    id<BrowsyWindow> win=windows.firstObject;
    NSString *title=win.activeTab.title;
    BOOL repeat=getenv("BROWSY_TEST_REPEAT")!=NULL;
    BOOL direct=getenv("BROWSY_TEST_DIRECT")!=NULL;
    const char *previous=getenv("BROWSY_TEST_PREVIOUS");
    if (settingsWindow) {
        if (windows.count!=1 || ![win.uniqueID isEqual:settingsWindow] || win.tabs.count!=2) {
            fputs("Settings created another window when the sidebar was collapsed.\n",stderr);
            exit(2);
        }
        if ([win.activeTab.URL isEqual:BrowsySettingsURL] && [title isEqual:@"Browsy Settings"] &&
            !win.activeTab.loading.boolValue) {
            BrowsyClose(@(settingsWindow.longLongValue),@(win.activeTab.uniqueID.longLongValue));
            settingsWindow=nil;
            checkedSettings=YES;
        }
    } else if (windows.count==1 && win.tabs.count==(previous ? 2 : 1)) {
        if (!started && !repeat && !direct && [title isEqual:@"New Tab"]) {
            started=YES;
            win.activeTab.URL=@(getenv("BROWSY_TEST_PAGE"));
        }
        // Require a different title on each launch. Chromium can show the
        // previous page title before a restored renderer has done any work.
        BOOL restored=!previous;
        if (previous) for (id<BrowsyTab> tab in win.tabs) {
            if ([tab.URL isEqual:@(previous)]) restored=YES;
        }
        if ([title isEqual:@(getenv("BROWSY_TEST_TITLE"))] && [win.activeTab.URL isEqual:@(getenv("BROWSY_TEST_PAGE"))] &&
            restored && (direct || repeat || started) && hasExpectedLayout(win)) {
            // Exercise the About panel's lookup only after Chromium starts.
            if (!repeat && !direct) {
                const char *expected=getenv("BROWSY_TEST_BUILD_ID");
                if (!expected || strlen(expected)!=10 || ![BrowsyBuildID() isEqual:@(expected)]) {
                    fputs("About Browsy build ID differs from codesign.\n",stderr);
                    exit(2);
                }
                NSMenu *application=NSApp.mainMenu.itemArray.firstObject.submenu;
                if (!checkApplicationMenu(application)) {
                    fputs("The application menu lost localized titles, actions or shortcuts.\n",stderr);
                    exit(2);
                }
                NSMenuItem *about=[application itemWithTag:40018];
                NSMenu *file=[NSApp.mainMenu itemAtIndex:1].submenu;
                NSMenuItem *picker=[file itemWithTitle:@"Import Arc Tabs and Folders…"];
                NSMenuItem *bookmarks=[file itemWithTitle:@"Import Chrome Bookmarks…"];
                if (!about || !picker || !bookmarks || [about.target validateMenuItem:about] ||
                    [picker.target validateMenuItem:picker] || [bookmarks.target validateMenuItem:bookmarks]) {
                    fputs("Background menus must keep desktop panels disabled.\n",stderr);
                    exit(2);
                }
            }
            if (getenv("BROWSY_TEST_COLLAPSED") && !checkedSettings) {
                settingsWindow=win.uniqueID;
                NSMenu *file=[NSApp.mainMenu itemAtIndex:1].submenu;
                NSMenuItem *folder=[file itemWithTitle:@"New Sidebar Folder…"];
                if (!folder || ![folder.target validateMenuItem:folder]) {
                    fputs("The folder shortcut is unavailable in a collapsed window.\n",stderr);
                    exit(2);
                }
                NSMenuItem *settings=[NSApp.mainMenu.itemArray.firstObject.submenu itemWithTitle:@"Settings…"];
                if (!settings || ![NSApp sendAction:settings.action to:settings.target from:settings]) exit(2);
                dispatch_after(dispatch_time(DISPATCH_TIME_NOW,50*NSEC_PER_MSEC),dispatch_get_main_queue(),^{checkWindow();});
                return;
            }
            if (checkedSettings) printf("Opened and closed Settings in place after a collapsed restart. ");
            printf("%s\n",previous ? "Opened incoming link once alongside the restored tab" :
                   direct ? "Opened incoming link once on first launch" :
                   repeat ? "Restored local page" : "First launch used the local new tab");
            fflush(stdout);
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW,500*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
                [NSApp terminate:nil];
            });
            return;
        }
    }
    if (++attempts>=160) {
        NSLog(@"Startup test timed out with %lu windows, %lu tabs and page %@",
            windows.count,win.tabs.count,title);
        exit(2);
    }
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,50*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
        checkWindow();
    });
}

void BrowsyCheckStartup(int count,const char **args) {
    if (!realHome || setenv("HOME",realHome,1)) exit(2);
    free(realHome);
    NSString *expected=[NSString stringWithFormat:@"--user-data-dir=%s/Library/Application Support/Browsy",getenv("BROWSY_TEST_HOME")];
    if (count<2 || ![expected isEqual:@(args[1])]) exit(2);
    if (getenv("BROWSY_TEST_PREPARE_ONLY")) _exit(0);
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,800*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
        checkWindow();
    });
}
