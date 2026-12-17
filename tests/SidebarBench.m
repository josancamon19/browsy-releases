// Time genuine AppKit actions and layout on the Mac without showing a window.
#if !defined(BROWSY_TEST_BUILD) || !defined(BROWSY_BACKGROUND)
#error Sidebar benchmarks require a background test bundle
#endif
#import "Browser.h"

// Instrument only the generated sidebar. The two real tabs use BrowsyRail.
@interface BrowsyRail (BenchLayout)
- (void)rebuild;
- (NSDictionary *)commandForDrag:(NSDictionary *)source onto:(NSButton *)button
                        fraction:(CGFloat)fraction mark:(NSInteger *)mark;
@end
@interface MeasuredRail : BrowsyRail
@property(nonatomic) NSUInteger rebuilds;
@end
@implementation MeasuredRail
- (void)rebuild {
    _rebuilds++;
    [super rebuild];
}
@end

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

static NSString *const localURL=@"http://localhost:49123/";
static NSString *const buildURL=@"https://build.invalid/log#latest";

static NSDictionary *tabView(BrowsyRail *rail,NSString *title,BOOL loading,NSString *url) {
    NSArray *tabs=@[
        @{@"tab":@101,@"url":url,@"name":title,@"loading":@(loading),@"active":@NO},
        @{@"tab":@102,@"url":@"https://editor.invalid/",@"name":@"Editor",@"loading":@NO,@"active":@YES}
    ];
    return request(@{@"op":@"view",@"window":rail.windowID,@"revision":rail.revision,@"tabs":tabs});
}

static void checkTabView(BrowsyRail *rail,NSDictionary *expected,CGFloat offset,BOOL visible) {
    NSScrollView *scroll=[rail valueForKey:@"scroll"];
    NSCAssert(NSMinY(scroll.documentVisibleRect)==offset,@"Tab update moved the saved list");
    NSCAssert([rail.view[@"selection"] isEqual:@102] && [rail.view[@"tabs"] isEqual:expected[@"tabs"]],
              @"A background update changed selection or left stale tab data");
    NSButton *target=nil,*editor=nil,*newTab=nil;
    for (NSButton *button in [rail valueForKey:@"buttons"]) {
        if ([[button valueForKey:@"kind"] isEqual:@"new"]) newTab=button;
        if (![[button valueForKey:@"kind"] isEqual:@"tab"]) continue;
        NSNumber *tab=[button valueForKey:@"item"][@"tab"];
        if ([tab isEqual:@101]) target=button;
        if ([tab isEqual:@102]) editor=button;
    }
    if (!visible) {
        NSCAssert(!target && !editor,@"An offscreen tab still has a button");
        return;
    }
    NSDictionary *row=expected[@"tabs"][0];
    NSString *title=row[@"name"],*compact=[target valueForKey:@"compactTitle"];
    NSCAssert(target && editor && NSContainsRect(scroll.documentVisibleRect,target.frame) &&
              NSContainsRect(scroll.documentVisibleRect,editor.frame),@"Live rows outside viewport");
    NSCAssert([[target valueForKey:@"item"] isEqual:row] &&
              [[editor valueForKey:@"item"] isEqual:expected[@"tabs"][1]],@"Stale loading or active state");
    NSCAssert([target.title isEqual:title] && [target.toolTip isEqual:title] &&
              [target.accessibilityLabel isEqual:title],@"Stale tab title or accessibility text");
    BOOL local=[title isEqual:@"localhost:49123"] && [row[@"url"] isEqual:localURL];
    NSCAssert(local ? [compact isEqual:@":49123"] : !compact,@"Incorrect compact localhost title");
    // Ask for the actual save command without starting a native drag or changing the library.
    NSInteger mark=0;
    NSDictionary *save=[rail commandForDrag:[target valueForKey:@"item"] onto:newTab fraction:0.5 mark:&mark];
    NSCAssert([save[@"op"] isEqual:@"add"] && [save[@"tab"] isEqual:@101] &&
              [save[@"url"] isEqual:row[@"url"]] && [save[@"name"] isEqual:title],
              @"Dragging the live tab would save a stale address or title");
}

static void checkSavedNavigation(MeasuredRail *rail,NSArray *windows) {
    // The last generated link is visible immediately above the two live tabs.
    NSString *saved=@"https://github.invalid/test/repo/blob/main/src/page4999.rs";
    for (NSString *url in @[saved,localURL]) {
        BOOL bound=[url isEqual:saved];
        NSDictionary *view=tabView(rail,@"localhost:49123",NO,url);
        NSUInteger before=rail.rebuilds;
        [rail update:view windows:windows];
        [rail layoutSubtreeIfNeeded];
        NSCAssert(rail.rebuilds>before && [rail.view[@"selection"] isEqual:@102] &&
                  [rail.view[@"tabs"] count]==(bound ? 1 : 2),@"Saved binding did not update the layout");
        NSUInteger matches=0;
        for (NSButton *button in [rail valueForKey:@"buttons"]) {
            NSDictionary *item=[button valueForKey:@"item"];
            if (![item[@"tab"] isEqual:@101]) continue;
            matches++;
            NSCAssert([[button valueForKey:@"kind"] isEqual:(bound ? @"saved" : @"tab")] &&
                      [item[@"url"] isEqual:url],@"The tab is still in its previous section");
        }
        NSCAssert(matches==1,@"The tab disappeared or was duplicated after navigation");
    }
}

static void tabUpdates(MeasuredRail *rail,NSArray *windows,CGFloat savedOffset) {
    NSScrollView *scroll=[rail valueForKey:@"scroll"];
    NSString *title=@"Build log", *url=localURL;
    BOOL loading=NO;
    NSDictionary *view=tabView(rail,title,loading,url);
    [rail update:view windows:windows];
    [rail layoutSubtreeIfNeeded];
    CGFloat bottom=NSHeight(scroll.documentView.frame)-NSHeight(scroll.contentView.bounds);
    NSCAssert(bottom>savedOffset && [view[@"saved_count"] integerValue]>=5000,@"Expected a long expanded folder");

    for (NSNumber *visible in @[@YES,@NO]) {
        CGFloat offset=visible.boolValue ? bottom : savedOffset;
        [scroll.documentView scrollPoint:NSMakePoint(0,offset)];
        [rail layoutSubtreeIfNeeded];
        checkTabView(rail,view,offset,visible.boolValue);
        for (NSString *field in @[@"Title",@"Loading",@"URL"]) {
            NSString *metric=[(visible.boolValue ? @"visible" : @"offscreen") stringByAppendingString:field];
            NSString *counts=[metric stringByAppendingString:@"Rebuilds"];
            for (int i=0;i<=40;i++) @autoreleasepool {
                if ([field isEqual:@"Title"]) {
                    title=[title isEqual:@"localhost:49123"] ? [NSString stringWithFormat:@"Build %d",i] : @"localhost:49123";
                } else if ([field isEqual:@"Loading"]) loading=!loading;
                else {
                    // The same title should shorten only at the matching localhost address.
                    title=@"localhost:49123";
                    url=[url isEqual:localURL] ? buildURL : localURL;
                }
                // Generate a real model reply, but time only its AppKit update.
                view=tabView(rail,title,loading,url);
                NSCAssert([view[@"revision"] isEqual:rail.revision],@"Saved rows changed during tab update");
                if (i && [field isEqual:@"URL"]) {
                    NSDictionary *prior=rail.view[@"tabs"][0], *next=view[@"tabs"][0];
                    NSCAssert([prior[@"tab"] isEqual:next[@"tab"]] && [prior[@"name"] isEqual:next[@"name"]] &&
                              [prior[@"loading"] isEqual:next[@"loading"]] && ![prior[@"url"] isEqual:next[@"url"]],
                              @"Expected a URL-only change");
                }
                NSUInteger before=rail.rebuilds;
                double begin=now();
                [rail update:view windows:windows];
                double duration=now()-begin;
                [rail layoutSubtreeIfNeeded];
                if (i) {
                    record(metric,duration);
                    record(counts,rail.rebuilds-before);
                }
                checkTabView(rail,view,offset,visible.boolValue);
            }
        }
    }
    // Scrolling back must materialize the latest address, title and loading state.
    [scroll.documentView scrollPoint:NSMakePoint(0,bottom)];
    [rail layoutSubtreeIfNeeded];
    checkTabView(rail,view,bottom,YES);
    checkSavedNavigation(rail,windows);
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
    MeasuredRail *rail=[[MeasuredRail alloc] initWithFrame:NSMakeRect(0,0,241,810)];
    rail.windowID=@0;
    NSArray *windows=@[@{@"window":rail.windowID,@"name":@"Benchmark"}];
    NSDictionary *command=@{@"op":@"view",@"window":rail.windowID,@"tabs":@[]};
    NSDictionary *initial=request(command);
    NSCAssert(!initial[@"folders"],@"First paint included every folder");
    NSDictionary *destinations=@{@"op":@"folders",@"window":rail.windowID,@"revision":initial[@"revision"]};
    NSDictionary *toggle=nil;
    for (NSDictionary *folder in request(destinations)[@"folders"]) {
        if ([folder[@"name"] isEqual:@"From Arc"]) request(@{@"op":@"toggle",@"id":folder[@"id"]});
        if ([folder[@"name"] isEqual:@"Benchmark"]) toggle=@{@"op":@"toggle",@"id":folder[@"id"]};
    }
    NSCAssert(toggle,@"Missing generated folder");
    NSCAssert(BrowsyRequest(destinations)[@"error"],@"A stale destination request succeeded");
    [rail update:request(command) windows:windows];
    for (int i=0;i<21;++i) @autoreleasepool {
        BOOL open=(i%2==0);
        double begin=now();
        request(toggle);
        NSDictionary *view=request(command);
        [rail update:view windows:windows];
        [rail layoutSubtreeIfNeeded];
        double end=now();
        NSCAssert(!view[@"folders"] && ![rail valueForKey:@"folderCache"],@"Layout loaded every folder");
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
    tabUpdates(rail,windows,offset);
    extern void BrowsyMeasureTabUpdates(void (*)(NSString *, double));
    BrowsyMeasureTabUpdates(record);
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
