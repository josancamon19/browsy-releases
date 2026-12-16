// One fixed CSV or local fixture directory in a disposable, separately
// linked test app. Chromium handles parsing and persistence itself.
// No hooks in Browsy.app, no desktop automation, no account or real Keychain.
#ifndef BROWSY_TEST_BUILD
#error This provider can only be linked into the isolated test application
#endif
#import "Browser.h"
#import <objc/runtime.h>

static NSURL *sample;
static BOOL consumed;

static NSArray *files(id self, SEL op) { return @[sample]; }
static void choose(id self, SEL op, void (^done)(NSModalResponse)) {
    if (consumed || !sample || ![NSFileManager.defaultManager fileExistsAtPath:sample.path]) {
        done(NSModalResponseCancel);
        return;
    }
    consumed=YES;
    dispatch_async(dispatch_get_main_queue(),^{ done(NSModalResponseOK); });
}
static void sheet(id self,SEL op,NSWindow *parent,void (^done)(NSModalResponse)) {
    choose(self,op,done);
}

static void stub(SEL selector,IMP impl) {
    Method m=class_getInstanceMethod(NSOpenPanel.class,selector);
    if (!m) exit(2);
    class_replaceMethod(NSOpenPanel.class,selector,impl,method_getTypeEncoding(m));
}

void BrowsyRunNativeTests(int count,const char **args) {
    if (![NSBundle.mainBundle.bundleIdentifier isEqual:@"com.browsy.desktop.migration-test"]) exit(2);
    BOOL testStore=NO;
    NSString *root;
    for(int i=1;i<count;++i) {
        NSString *arg=@(args[i]);
        if ([arg isEqual:@"--use-mock-keychain"]) testStore=YES;
        if ([arg hasPrefix:@"--user-data-dir="]) root=[arg substringFromIndex:@"--user-data-dir=".length];
    }
    if (!testStore || ![root.lastPathComponent hasPrefix:@"browsy-agent."] ||
        ![root.stringByDeletingLastPathComponent.stringByStandardizingPath isEqual:NSTemporaryDirectory().stringByStandardizingPath]) exit(2);
    NSURL *fixture=[NSURL fileURLWithPath:[root stringByAppendingPathComponent:@"local-extension"] isDirectory:YES];
    BOOL folder=[NSFileManager.defaultManager fileExistsAtPath:
        [fixture URLByAppendingPathComponent:@"manifest.json"].path];
    sample=folder ? fixture : [NSURL fileURLWithPath:[root stringByAppendingPathComponent:@"example.csv"]];
    stub(@selector(URLs),(IMP)files);
    stub(@selector(beginWithCompletionHandler:),(IMP)choose);
    stub(@selector(beginSheetModalForWindow:completionHandler:),(IMP)sheet);
}
