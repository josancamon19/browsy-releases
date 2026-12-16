// Walk the same AppKit tab objects as the production refresh with generated
// records. Only the two existing test tabs run in Chromium.
#if !defined(BROWSY_TEST_BUILD) || !defined(BROWSY_BACKGROUND)
#error Tab measurements require the background test bundle
#endif
#import "Browser.h"

@interface SampleTab : NSObject <BrowsyTab>
@property(strong) NSString *uniqueID;
@property(strong) NSString *title;
@property(copy) NSString *URL;
@property(strong) NSNumber *loading;
@end
@implementation SampleTab
@end

extern BOOL BrowsyTestReadTabs(id<BrowsyWindow>,BrowsyRail *,NSArray *);
static NSDictionary *ordinary(BrowsyRail *rail, SampleTab *tab) {
    for (NSDictionary *row in rail.view[@"tabs"]) {
        if ([row[@"tab"] longLongValue]==tab.uniqueID.longLongValue) return row;
    }
    return nil;
}

void BrowsyMeasureTabUpdates(void (*record)(NSString *, double)) {
    // Keep this snapshot separate from the two-tab layout benchmark and
    // the live window. The real window supplies only its selected index.
    id<BrowsyWindow> window=NSApp.appleScriptWindows.firstObject;
    BrowsyRail *rail=[[BrowsyRail alloc] initWithFrame:NSMakeRect(0,0,241,810)];
    rail.windowID=@70001;
    NSMutableArray<SampleTab *> *tabs=[NSMutableArray array];
    for (int i=0;i<100;i++) {
        SampleTab *tab=[SampleTab new];
        tab.uniqueID=[NSString stringWithFormat:@"%d",80001+i];
        tab.URL=[NSString stringWithFormat:@"https://project.invalid/path/%d",i];
        tab.title=[NSString stringWithFormat:@"Source file %d",i];
        tab.loading=@NO;
        [tabs addObject:tab];
    }
    SampleTab *pin=tabs[3], *saved=tabs[7], *page=tabs[95];
    pin.URL=@"https://mail.google.com/";
    saved.URL=@"http://localhost:3000/";
    BOOL initial=BrowsyTestReadTabs(window,rail,tabs);
    NSCAssert(initial && [rail.view[@"tabs"] count]==98,@"Expected a bound pin and project");
    NSNumber *revision=rail.revision,*selection=rail.view[@"selection"];
    for (NSString *key in @[@"sameSnapshot",@"inboxTitle",@"pageTitle"]) {
        for (int i=0;i<=40;i++) @autoreleasepool {
            if ([key isEqual:@"inboxTitle"]) pin.title=[NSString stringWithFormat:@"Inbox (%d)",i];
            if ([key isEqual:@"pageTitle"]) page.title=[NSString stringWithFormat:@"Review %d — 编辑",i];
            double begin=NSProcessInfo.processInfo.systemUptime*1000;
            BOOL requested=BrowsyTestReadTabs(window,rail,tabs);
            double duration=NSProcessInfo.processInfo.systemUptime*1000-begin;
            if (i) {
                record(key,duration);
                record([key stringByAppendingString:@"Requests"],requested);
            }
            NSDictionary *favorite=[rail.view[@"favorites"] firstObject];
            NSCAssert([favorite[@"name"] isEqual:@"Gmail"] && [favorite[@"tab"] isEqual:@80004] &&
                [ordinary(rail,page)[@"name"] isEqual:page.title] &&
                [rail.revision isEqual:revision] && [rail.view[@"selection"] isEqual:selection],
                @"Title update changed an assignment or left a stale row");
        }
    }
    // Check simultaneous changes, blank fallbacks and the navigation that
    // brings a formerly bound tab's latest title back into the visible list.
    saved.title=@"Running tests";
    pin.title=@"Inbox (99)";
    page.title=@"  Résumé  ";
    tabs[4].title=@"Other file";
    BrowsyTestReadTabs(window,rail,tabs);
    NSCAssert(!ordinary(rail,saved) && !ordinary(rail,pin) &&
        [ordinary(rail,page)[@"name"] isEqual:page.title] &&
        [ordinary(rail,tabs[4])[@"name"] isEqual:tabs[4].title],@"Missed a batch of title changes");
    // A duplicate at the same URL retains its own title and ordinary row.
    SampleTab *duplicate=tabs[43];
    duplicate.URL=pin.URL;
    BrowsyTestReadTabs(window,rail,tabs);
    duplicate.title=@"Second inbox";
    pin.title=@"Inbox (100)";
    BrowsyTestReadTabs(window,rail,tabs);
    NSCAssert([ordinary(rail,duplicate)[@"name"] isEqual:duplicate.title] && !ordinary(rail,pin),
        @"A duplicate borrowed its favorite's identity");
    duplicate.URL=@"https://project.invalid/again";
    BrowsyTestReadTabs(window,rail,tabs);
    page.title=@" \u00a0\n\t ";
    BrowsyTestReadTabs(window,rail,tabs);
    NSCAssert([ordinary(rail,page)[@"name"] isEqual:page.URL],@"Lost the blank title fallback");
    page.URL=@"chrome://newtab/";
    BrowsyTestReadTabs(window,rail,tabs);
    page.title=@"An internal title";
    BrowsyTestReadTabs(window,rail,tabs);
    NSCAssert([ordinary(rail,page)[@"name"] isEqual:@"Start Page"],@"Replaced the internal title");
    saved.URL=@"https://elsewhere.invalid/test";
    pin.URL=@"https://elsewhere.invalid/mail";
    page.loading=@YES;
    BrowsyTestReadTabs(window,rail,tabs);
    NSCAssert([rail.view[@"tabs"] count]==100 && [ordinary(rail,saved)[@"name"] isEqual:saved.title] &&
        [ordinary(rail,pin)[@"name"] isEqual:pin.title] && [ordinary(rail,page)[@"loading"] boolValue],
        @"Navigation or loading was skipped after a title change");
    BrowsyRequest(@{@"op":@"forget",@"window":rail.windowID});
}
