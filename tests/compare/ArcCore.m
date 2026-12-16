// Test-only host for the ArcCore builds checked by arc-core.sh. Arc and Dia
// use separate processes without their desktop apps, accounts or sidebars.
#import <Cocoa/Cocoa.h>
#import <objc/runtime.h>
#include <unistd.h>

extern void AperitifCheckInitialized(void);
__attribute__((constructor)) static void initializeAllocator(void) {
    AperitifCheckInitialized();
}

@interface ArcBrowserApplicationConfiguration : NSObject
- (instancetype)init:(int)argc argv:(NSArray *)argv profilePath:(NSString *)path
    applicationID:(NSUInteger)appID isProduction:(BOOL)production
    sessionRestorationPolicy:(NSUInteger)policy shouldLoadAllProfilesAtStartup:(BOOL)load
    quitRunLoopOnTermination:(BOOL)quit userDefaultsSuiteName:(NSString *)suite;
@end
@interface ArcBrowserApplication : NSObject
- (instancetype)init:(id)delegate;
- (NSInteger)initialize:(ArcBrowserApplicationConfiguration *)config;
- (BOOL)createBrowserContext:(NSString *)name isHidden:(BOOL)hidden type:(NSUInteger)type
    completion:(void(^)(id))callback error:(NSError **)error;
- (NSInteger)run;
@end
@interface ArcWebContentsConfiguration : NSObject
@property BOOL foreground;
@property BOOL initiallyHidden;
@end
@interface ArcWebContentsNavigationController : NSObject
- (id)load:(NSURL *)url initiatorOrigin:(id)origin;
@end
@interface ArcWebContents : NSObject
@property NSInteger visibility;
@property CGSize pendingRenderFrameViewportSize;
@property(readonly) ArcWebContentsNavigationController *navigationController;
@property(readonly) NSView *nativeView;
- (NSView *)createPaneHostView;
- (void)attachToPaneHostView:(NSView *)view;
- (void)detachFromPaneHostView:(NSView *)view;
@end
@interface ArcBrowserContext : NSObject
- (ArcWebContents *)createWebContents:(ArcWebContentsConfiguration *)configuration;
@end

@interface BackgroundApp : NSApplication
@property(getter=isHandlingSendEvent) BOOL handlingSendEvent;
@end
@implementation BackgroundApp
@end

@interface Workload : NSObject
@property(weak) ArcBrowserApplication *browser;
@property(strong) ArcBrowserContext *context;
@property(strong) NSWindow *holder;
@property(strong) NSMutableArray<ArcWebContents *> *pages;
@property(copy) NSArray<NSString *> *locations;
@end

@implementation Workload
- (void)advance {
    NSUInteger index = self.pages.count;
    if (index >= self.locations.count) _exit(3);
    NSURL *url = [NSURL URLWithString:self.locations[index]];
    if (![url.scheme isEqual:@"http"] || !url.port || url.user || url.password ||
        !([url.host isEqual:@"127.0.0.1"] || [url.host hasSuffix:@".localhost"])) _exit(3);

    // A detached, fixed-size capture surface leaves every page visible. Use a
    // single never-shown NSWindow so web pages observe real tab transitions.
    NSRect frame = NSMakeRect(0,0,1195,859);
    ArcWebContents *old = self.pages.lastObject;
    if (old) {
        [old detachFromPaneHostView:self.holder.contentView];
        old.visibility = 0;
    } else {
        self.holder = [[NSWindow alloc] initWithContentRect:frame styleMask:NSWindowStyleMaskBorderless
            backing:NSBackingStoreBuffered defer:YES];
    }
    ArcWebContentsConfiguration *config = [ArcWebContentsConfiguration new];
    config.foreground = YES;
    config.initiallyHidden = NO;
    ArcWebContents *page = [self.context createWebContents:config];
    page.pendingRenderFrameViewportSize = frame.size;
    NSView *view = [page createPaneHostView];
    view.frame = frame;
    self.holder.contentView = view;
    [page attachToPaneHostView:view];
    page.nativeView.frame = frame;
    page.visibility = 2;
    if (self.holder.visible || NSApp.active) _exit(2);
    [self.pages addObject:page];
    [page.navigationController load:url initiatorOrigin:nil];
}

- (void)didInitializeBrowserProcess {
    dispatch_async(dispatch_get_main_queue(), ^{
        BOOL ok = [self.browser createBrowserContext:@"Benchmark" isHidden:NO type:0 completion:^(id context) {
            if (![context isKindOfClass:ArcBrowserContext.class]) _exit(3);
            self.context = context;
            self.pages = [NSMutableArray array];
            [self advance];
            // The host has no toolbar or popup UI. The server signals the
            // same next-tab step that the other browsers run via window.open.
            NSFileHandle.fileHandleWithStandardInput.readabilityHandler = ^(NSFileHandle *input){
                NSData *data = input.availableData;
                if (!data.length) { input.readabilityHandler = nil; return; }
                if (data.length != 1 || *(const char *)data.bytes != 'n') _exit(3);
                dispatch_async(dispatch_get_main_queue(), ^{ [self advance]; });
            };
        } error:NULL];
        if (!ok) _exit(3);
    });
}
- (void)didConnectToNetworkProcess {}
- (void)didReceiveGPUInfoUpdate:(id)update {}
- (void)doesNotRecognizeSelector:(SEL)sel {
    fprintf(stderr,"Unsupported ArcCore callback %s\n",sel_getName(sel));
    _exit(3);
}
@end

int main(int argc, const char **argv) {
    @autoreleasepool {
        if (![NSBundle.mainBundle.infoDictionary[@"LSBackgroundOnly"] boolValue]) return 2;
        // The two engines have the same install name. Check the image
        // containing the live browser class before starting a trial.
        const char *image = class_getImageName([ArcBrowserApplication class]);
        NSString *expected = [NSBundle.mainBundle.privateFrameworksPath
            stringByAppendingPathComponent:@"ArcCore.framework/ArcCore"];
        if (!image || ![[NSString stringWithUTF8String:image].stringByResolvingSymlinksInPath
                isEqualToString:expected.stringByResolvingSymlinksInPath]) {
            fprintf(stderr, "The browser class did not load from this test host.\n");
            return 2;
        }
        NSArray *args = NSProcessInfo.processInfo.arguments;
        if (argc < 4 || strcmp(argv[1],"--headless=new") || strncmp(argv[2],"--user-data-dir=/",17)
            || ![args containsObject:@"--use-mock-keychain"]) return 2;
        NSString *path = [args[2] substringFromIndex:16];
        if (![path.lastPathComponent hasPrefix:@"browsy-agent."] ||
            ![path.stringByDeletingLastPathComponent.stringByResolvingSymlinksInPath
                isEqual:NSTemporaryDirectory().stringByResolvingSymlinksInPath] ||
            ![NSHomeDirectory() isEqual:[path stringByAppendingPathComponent:@"user"]]) return 2;
        NSNotificationCenter *events = NSNotificationCenter.defaultCenter;
        [events addObserverForName:NSApplicationWillBecomeActiveNotification object:nil queue:nil
            usingBlock:^(NSNotification *note){ _exit(2); }];
        [events addObserverForName:NSApplicationDidFinishLaunchingNotification object:nil queue:nil
            usingBlock:^(NSNotification *note){
                if (NSApp.active || NSApp.activationPolicy != NSApplicationActivationPolicyProhibited) _exit(2);
            }];
        [BackgroundApp sharedApplication];
        if (NSApp.active || NSApp.activationPolicy != NSApplicationActivationPolicyProhibited) return 2;
        Workload *work = [Workload new];
        work.locations = [NSProcessInfo.processInfo.environment[@"BROWSY_LOCAL_TABS"] componentsSeparatedByString:@" "];
        if (!work.locations.count || ![work.locations.firstObject isEqual:args.lastObject]) return 2;
        ArcBrowserApplicationConfiguration *config = [[ArcBrowserApplicationConfiguration alloc]
            init:argc argv:args profilePath:path applicationID:0 isProduction:NO sessionRestorationPolicy:0
            shouldLoadAllProfilesAtStartup:NO quitRunLoopOnTermination:YES
            userDefaultsSuiteName:@"com.browsy.compare.arckit"];
        ArcBrowserApplication *app = [[ArcBrowserApplication alloc] init:work];
        work.browser = app;
        if ([app initialize:config] != 0) return 3;
        return (int)[app run];
    }
}
