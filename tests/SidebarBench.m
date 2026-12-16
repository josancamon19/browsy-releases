// Time genuine AppKit actions and layout on the Mac without showing a window.
#if !defined(BROWSY_TEST_BUILD) || !defined(BROWSY_BACKGROUND)
#error Sidebar benchmarks require a background test bundle
#endif
#import "Browser.h"

static NSString *output;
static NSMutableDictionary<NSString *,NSMutableArray *> *samples;
static int presses;
static double now(void) { return NSProcessInfo.processInfo.systemUptime*1000; }

static void record(NSString *name,double duration) {
    if (!samples[name]) samples[name]=[NSMutableArray array];
    [samples[name] addObject:@(duration)];
}

static NSDictionary *request(NSDictionary *command) {
    NSDictionary *reply=BrowsyRequest(command);
    NSCAssert(!reply[@"error"],@"Model error in %@: %@",command[@"op"],reply[@"error"]);
    return reply;
}

// Drive an independent rail with generated data so the only two Chromium
// tabs in this process remain the local Start Page and Settings.
static void libraryBench(void) {
    NSMutableString *md=[NSMutableString stringWithString:@"# Arc Data Export\n## Benchmark\n"];
    for (int i=0;i<5000;++i) {
        [md appendFormat:@"- [Repository page %d](https://github.invalid/test/repo/blob/main/src/page%d.rs)\n",i,i];
    }
    NSDictionary *added=request(@{@"op":@"import_arc",@"markdown":md,@"preview":@NO});
    NSCAssert([added[@"pages"] integerValue]==5000,@"Unexpected import size");
    BrowsyRail *rail=[[BrowsyRail alloc] initWithFrame:NSMakeRect(0,0,241,810)];
    rail.windowID=@0;
    NSArray *windows=@[@{@"window":rail.windowID,@"name":@"Benchmark"}];
    NSDictionary *command=@{@"op":@"view",@"window":rail.windowID,@"tabs":@[]};
    NSDictionary *toggle=nil;
    for (NSDictionary *folder in request(command)[@"folders"]) {
        if ([folder[@"name"] isEqual:@"From Arc"]) request(@{@"op":@"toggle",@"id":folder[@"id"]});
        if ([folder[@"name"] isEqual:@"Benchmark"]) toggle=@{@"op":@"toggle",@"id":folder[@"id"]};
    }
    NSCAssert(toggle,@"Missing generated folder");
    [rail update:request(command) windows:windows];
    for (int i=0;i<21;++i) @autoreleasepool {
        BOOL open=(i%2==0);
        double begin=now();
        request(toggle);
        NSDictionary *view=request(command);
        [rail update:view windows:windows];
        [rail layoutSubtreeIfNeeded];
        double end=now();
        NSCAssert(([view[@"saved_count"] integerValue]>=5000)==open,@"Wrong folder state");
        if (i) record(open ? @"expand" : @"collapse",end-begin);
    }
    NSScrollView *scroll=[rail valueForKey:@"scroll"];
    for (NSNumber *step in @[@4,@30]) {
        [scroll.documentView scrollPoint:NSZeroPoint];
        for (int i=1;i<=31;i++) @autoreleasepool {
            CGFloat y=34*i*step.integerValue;
            double begin=now();
            [scroll.documentView scrollPoint:NSMakePoint(0,y)];
            [rail layoutSubtreeIfNeeded];
            double end=now();
            NSCAssert(NSMinY(scroll.documentVisibleRect)==y,@"No scrolling");
            if (i>1) record(step.intValue==4 ? @"scroll4" : @"scroll30",end-begin);
        }
    }
    NSCAssert([[rail valueForKey:@"savedStart"] integerValue]>850,@"Missing last viewport");
    // Shrink and grow in small steps while the 5,000-link folder is open.
    // Keep the same saved rows on screen and time layout separately from drawing.
    CGFloat offset=NSMinY(scroll.documentVisibleRect);
    for (NSString *axis in @[@"height",@"width"]) {
        for (int i=1;i<=60;i++) @autoreleasepool {
            int step=MIN(i,60-i);
            NSSize size=[axis isEqual:@"height"] ? NSMakeSize(241,810-step*14) : NSMakeSize(241-step*4,810);
            double begin=now();
            [rail setFrameSize:size];
            [rail layoutSubtreeIfNeeded];
            record(axis,now()-begin);
            NSCAssert(NSMinY(scroll.documentVisibleRect)==offset && NSWidth(scroll.frame)==size.width &&
                      NSMaxY(scroll.frame)==size.height-47,@"Sidebar lost its place during resize");
        }
    }
    NSData *data=[NSJSONSerialization dataWithJSONObject:samples options:0 error:nil];
    NSCAssert([data writeToFile:output atomically:YES],@"Could not save measurements");
}

static void measure(void) {
    id<BrowsyWindow> win=NSApp.appleScriptWindows.firstObject;
    BrowsyRail *rail=nil;
    for (NSView *v in win.nativeHandle.contentView.subviews) {
        if ([v isKindOfClass:BrowsyRail.class] && !v.hidden) rail=(BrowsyRail *)v;
    }
    if (rail && win.tabs.count==1 && [win.activeTab.title isEqual:@"New Tab"]) {
        BrowsyOpen(rail.windowID,BrowsySettingsURL);
    }
    if (rail && win.tabs.count==2 && !win.tabs.firstObject.loading.boolValue && !win.tabs.lastObject.loading.boolValue) {
        if (presses==42) {
            NSBitmapImageRep *bitmap=[rail bitmapImageRepForCachingDisplayInRect:rail.bounds];
            NSCAssert(bitmap,@"No AppKit bitmap");
            for (int i=0;i<=20;++i) @autoreleasepool {
                double begin=now();
                [rail cacheDisplayInRect:rail.bounds toBitmapImageRep:bitmap];
                if (i) record(@"draw",now()-begin);
            }
            libraryBench();
            return;
        }
        for (NSButton *button in [rail valueForKey:@"buttons"]) {
            NSDictionary *row=[button valueForKey:@"item"];
            NSNumber *target=row[@"tab"];
            if (!target.longLongValue || [row[@"active"] boolValue]) continue;
            // Alternate both directions in each group. Drop one warm-up
            // press from each, and keep timers out of the measured interval.
            BOOL queued=presses%4==1 || presses%4==2;
            if (queued) [NSNotificationCenter.defaultCenter postNotificationName:NSWindowDidUpdateNotification
                                                                         object:win.nativeHandle];
            double begin=now();
            [button sendAction:button.action to:button.target];
            double end=now();
            NSDictionary *selected=[button valueForKey:@"item"];
            NSCAssert(win.activeTab.uniqueID.longLongValue==target.longLongValue &&
                      [selected[@"tab"] isEqual:target] && [selected[@"active"] boolValue],@"Selection did not settle");
            if (presses>=2) record(queued ? @"queued" : @"ordinary",end-begin);
            presses++;
            break;
        }
    }
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,(60+presses%4*12)*NSEC_PER_MSEC),
                   dispatch_get_main_queue(),^{measure();});
}

void BrowsyRunNativeTests(int count,const char **args) {
    if (![NSBundle.mainBundle.bundleIdentifier isEqual:@"com.browsy.desktop.test"]) exit(2);
    for (int i=1;i<count;i++) {
        NSString *arg=@(args[i]);
        if (![arg hasPrefix:@"--user-data-dir="]) continue;
        NSString *dir=[arg substringFromIndex:@"--user-data-dir=".length];
        if (![dir.lastPathComponent hasPrefix:@"browsy-agent."]) exit(2);
        output=[dir stringByAppendingPathComponent:@"measurements.json"];
    }
    if (!output) exit(2);
    samples=[NSMutableDictionary dictionary];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,800*NSEC_PER_MSEC),dispatch_get_main_queue(),^{measure();});
}
