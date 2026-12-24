#import "Browser.h"
#import "Favicons.h"
#import "Welcome.h"
#import <Cocoa/Cocoa.h>
#import <objc/runtime.h>
#include <stdbool.h>

extern int ChromeMain(int argc, const char **argv);
extern void AperitifCheckInitialized(void);
extern int browsy_start(int (*enter)(int, const char **, void *, bool), void (*report)(const char *));

// Finder launches have no visible stderr. Only a failed desktop launch can
// reach an alert here. Background builds route BrowsyAlert to stderr.
static void startupError(const char *message) {
    @autoreleasepool {
#ifndef BROWSY_BACKGROUND
        [NSApplication sharedApplication];
#endif
        BrowsyAlert(@(message));
    }
}

#ifdef BROWSY_BACKGROUND
// Only the command-line helper and disposable, unattended tests use this
// entry point. Do not let an engine update turn them into foreground apps.
static void requireBackground(void) {
    // This launch policy is never localized. A localized bundle lookup starts
    // XPC workers before Chromium forks its first helper.
    if (![NSBundle.mainBundle.infoDictionary[@"LSBackgroundOnly"] boolValue]) {
        fputs("Missing background-only bundle setting.\n",stderr);
        exit(2);
    }
    NSNotificationCenter *events=NSNotificationCenter.defaultCenter;
    [events addObserverForName:NSApplicationWillBecomeActiveNotification object:nil queue:nil usingBlock:^(NSNotification *n){
        fputs("Unexpected attempt to activate a background browser.\n",stderr);
        _exit(2);
    }];
    [events addObserverForName:NSApplicationDidFinishLaunchingNotification object:nil queue:nil usingBlock:^(NSNotification *n){
        if (NSApp.isActive || NSApp.activationPolicy!=NSApplicationActivationPolicyProhibited) {
            fputs("Background browser lost its activation restriction.\n",stderr);
            _exit(2);
        }
    }];
}
#endif

// The framework requires this allocator check before the first browser call.
__attribute__((constructor)) static void checkAllocator(void) {
    AperitifCheckInitialized();
}

#ifndef BROWSY_BACKGROUND
static void onceAtLaunch(NSString *name, dispatch_block_t action) {
    __block id token=nil;
    token=[NSNotificationCenter.defaultCenter addObserverForName:name object:nil queue:nil
        usingBlock:^(NSNotification *note) {
            [NSNotificationCenter.defaultCenter removeObserver:token];
            token=nil;
            action();
        }];
}

// A URL sent by Launch Services arrives between the two launch notifications.
// Chromium opens it, then its restored selection hides the new tab. Buffer
// initial web links and files until the engine has finished restoring.
// Chromium still handles validation, profiles, ordering and navigation.
typedef void (*OpenURLs)(id, SEL, NSApplication *, NSArray<NSURL *> *);
static void deferLaunchLinks(void) {
    onceAtLaunch(NSApplicationWillFinishLaunchingNotification, ^{
        id delegate=NSApp.delegate;
        SEL selector=@selector(application:openURLs:);
        Method method=class_getInstanceMethod(object_getClass(delegate),selector);
        if (!method) return;

        OpenURLs original=(OpenURLs)method_getImplementation(method);
        __block NSMutableArray<NSArray<NSURL *> *> *batches=[NSMutableArray array];
        IMP pending=imp_implementationWithBlock(^(id target, NSApplication *app, NSArray<NSURL *> *urls) {
            BOOL defer=target==delegate && app==NSApp && batches && urls.count;
            for (NSURL *url in urls) {
                NSString *scheme=url.scheme.lowercaseString;
                if (!url.isFileURL && ![scheme isEqual:@"https"] && ![scheme isEqual:@"http"]) {
                    defer=NO;
                    break;
                }
            }
            if (defer) [batches addObject:urls.copy];
            else original(target,selector,app,urls);
        });
        method_setImplementation(method,pending);
        onceAtLaunch(NSApplicationDidFinishLaunchingNotification, ^{
            NSArray *links=batches.copy;
            batches=nil;
            if (method_getImplementation(method)==pending) {
                method_setImplementation(method,(IMP)original);
                imp_removeBlock(pending);
            }
            if (!links.count) return;
            dispatch_async(dispatch_get_main_queue(), ^{
                for (NSArray *urls in links) original(delegate,selector,NSApp,urls);
            });
        });
    });
}
#endif

static BOOL newProfile;
BOOL BrowsyIsFirstLaunch(void) { return newProfile; }

// First run must process Chromium Initial Preferences. Ask the engine to defer
// its window, then create a regular one without the upstream onboarding tab.
static void openInitialWindow(int count,const char **args,BOOL agent) {
    BOOL deferred=NO;
    NSMutableArray *addresses=[NSMutableArray array];
    for (int i=1;i<count;i++) {
        if (!strcmp(args[i],"--no-startup-window")) deferred=YES;
        else if (args[i][0]!='-') [addresses addObject:@(args[i])];
    }
    newProfile=deferred && !agent;
    if (!deferred) {
#ifndef BROWSY_BACKGROUND
        if (!agent) deferLaunchLinks();
#endif
        return;
    }
    [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidFinishLaunchingNotification
        object:nil queue:nil usingBlock:^(NSNotification *note) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (NSApp.appleScriptWindows.count) return;
            BrowsyNewWindow();
            id<BrowsyWindow> win=NSApp.appleScriptWindows.firstObject;
            if (addresses.count && win) {
                win.activeTab.URL=addresses.firstObject;
                for (NSUInteger i=1;i<addresses.count;i++) BrowsyOpen(@(win.uniqueID.longLongValue),addresses[i]);
            } else if (win && BrowsyIsFirstLaunch()) {
                // First ordinary launch only. Incoming links, restored windows,
                // debugging and upgrades must retain their original selection.
                BrowsyOfferWelcome(win);
            }
        });
    }];
}

static int enterBrowser(int count, const char **args, void *sidebar, bool agent) {
#ifdef BROWSY_VERIFY_STARTUP
    extern void BrowsyCheckStartup(int, const char **);
    if (agent) return 2;
    @autoreleasepool { BrowsyCheckStartup(count,args); }
    const char *testArgs[count+3];
    memcpy(testArgs,args,count*sizeof(*args));
#ifdef BROWSY_BACKGROUND
    // Headless Chrome adds --no-first-run. Restore the first-run path only
    // for the initial launch of the isolated startup fixture.
    for (int i=1;i<count;i++) {
        if (!strcmp(args[i],"--no-startup-window")) {
            testArgs[count++]="--force-first-run";
            break;
        }
    }
#endif
    testArgs[count++]="--use-mock-keychain";
    testArgs[count]=NULL;
    args=testArgs;
#endif
    @autoreleasepool {
        // The Rust launcher supplies this path for both normal and temporary sessions.
        if (count>1 && !strncmp(args[1],"--user-data-dir=/",17))
            [BrowsyFavicon useUserDataDirectory:@(args[1]+16)];
        BrowsyInstall(sidebar,agent);
        openInitialWindow(count,args,agent);
    }
#ifdef BROWSY_TEST_BUILD
    extern void BrowsyRunNativeTests(int, const char **);
    if (!agent) return 1;
    @autoreleasepool { BrowsyRunNativeTests(count, args); }
#ifdef BROWSY_CALL_TEST
    // The hosted desktop test needs the real permission bubble. Substitute
    // generated devices only, leaving Chromium's chooser policy untouched.
    const char *callArgs[count+4];
    memcpy(callArgs,args,count*sizeof(*args));
    callArgs[count++]="--enable-automation";
    callArgs[count++]="--mute-audio";
    callArgs[count++]="--use-fake-device-for-media-stream";
    callArgs[count]=NULL;
    args=callArgs;
#endif
#endif
#ifdef BROWSY_BACKGROUND
    const char *quietArgs[count+13];
    memcpy(quietArgs,args,count*sizeof(*args));
#ifdef BROWSY_PICKER_TEST
    // Headless Chromium cancels every native file selection. For these two
    // fixtures the test runner creates only hidden DevTools targets instead.
    quietArgs[count++]="--no-startup-window";
#else
    quietArgs[count++]="--headless=new";
    quietArgs[count++]="--enable-gpu";
    // Reserve enough room for desktop coding sites beside the vertical tabs.
    quietArgs[count++]="--screen-info={1600x1000}";
    quietArgs[count++]="--window-size=1440,900";
#if defined(BROWSY_MEDIA_TEST) || defined(BROWSY_TAB_SHARE_TEST)
    // Never change device selection, prompts or audio in production.
    quietArgs[count++]="--enable-automation";
    quietArgs[count++]="--mute-audio";
#ifdef BROWSY_MEDIA_TEST
    quietArgs[count++]="--use-fake-device-for-media-stream";
#else
    quietArgs[count++]="--auto-select-tab-capture-source-by-title=Browsy Synthetic Share Target";
#endif
#endif
#ifdef BROWSY_COMPARE_TABS
    extern void BrowsyCheckRailOnSignal(void);
    @autoreleasepool { BrowsyCheckRailOnSignal(); }
#endif
#if defined(BROWSY_COMPARE_TABS) || defined(BROWSY_COMPARE_PROJECT)
    // The loopback controller opens the next tab without a click.
    // The normal agent and desktop builds keep Chromium's popup policy.
    quietArgs[count++]="--disable-popup-blocking";
#endif
#ifdef BROWSY_COMPARE_SITES
    // Verify public page loads in a test-only build. Rust has already
    // validated the temporary profile. Never write a trace outside it.
    if (!agent || count<2 || strncmp(args[1],"--user-data-dir=/",17)) return 2;
    char tracePath[PATH_MAX+64];
    int n=snprintf(tracePath,sizeof(tracePath),"--trace-startup-file=%s/load.json",args[1]+16);
    if (n<0 || (size_t)n>=sizeof(tracePath)) return 2;
    quietArgs[count++]="--trace-startup=loading,blink.user_timing,devtools.timeline";
#ifdef BROWSY_COMPARE_PROJECT
    quietArgs[count++]="--trace-startup-duration=80";
#else
    quietArgs[count++]="--trace-startup-duration=36";
#endif
    quietArgs[count++]="--trace-startup-format=json";
    quietArgs[count++]=tracePath;
#endif
#endif
    quietArgs[count]=NULL;
    args=quietArgs;
#endif
    return ChromeMain(count, args);
}

#if (defined(BROWSY_BACKGROUND) || defined(BROWSY_VISIBLE_AGENT)) && !defined(BROWSY_VERIFY_STARTUP)
int main(int argc,char **argv) {
    // Reject Finder launches before the Rust bootstrap can touch a profile.
    if (argc<3 || strcmp(argv[1],"--agent")) return 2;
#if defined(BROWSY_COMPARE_TABS) || defined(BROWSY_COMPARE_SITES) || defined(BROWSY_MEDIA_TEST) || defined(BROWSY_TAB_SHARE_TEST)
#if defined(BROWSY_COMPARE_SITES) || defined(BROWSY_MEDIA_TEST) || defined(BROWSY_TAB_SHARE_TEST)
    if (argc!=4) return 2;
#endif
#ifdef BROWSY_TAB_SHARE_TEST
    const char *actions=getenv("GITHUB_ACTIONS"), *runner=getenv("RUNNER_ENVIRONMENT");
    if (!actions || strcmp(actions,"true") || !runner || strcmp(runner,"github-hosted")) return 2;
#endif
    // A second launch can restore the one local page already open.
    if (argc>3) @autoreleasepool {
        if (argc!=4) return 2;
        NSURLComponents *url=[NSURLComponents componentsWithString:@(argv[3])];
        if (![url.scheme isEqual:@"http"] || ![url.host isEqual:@"127.0.0.1"] ||
            !url.port || url.user || url.password) return 2;
    }
#endif
#else
int main(int argc,char **argv) {
#if !defined(BROWSY_BACKGROUND) && !defined(BROWSY_VISIBLE_AGENT)
    // Leave ordinary launches, forwarded arguments and agent sessions alone.
    // Don't initialize AppKit before Chromium on the normal startup path.
    if (argc==1 && !strncmp(argv[0],"/Volumes/",9)) @autoreleasepool {
        extern BOOL BrowsyOfferInstall(void);
        if (BrowsyOfferInstall()) return 0;
    }
#endif
#endif
#ifdef BROWSY_BACKGROUND
    @autoreleasepool { requireBackground(); }
#endif
#ifdef BROWSY_VERIFY_STARTUP
    extern void BrowsyUseTestHome(void);
    BrowsyUseTestHome();
#endif
    // Match Chromium's Mac entry point. Cocoa owns its own autorelease pools.
    exit(browsy_start(enterBrowser, startupError));
}
