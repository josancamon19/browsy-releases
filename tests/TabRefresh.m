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

// readTabs only needs the one-based active index from its window.
@interface SampleSelection : NSObject
@property(copy) NSNumber *activeTabIndex;
@end
@implementation SampleSelection
@end

extern BOOL BrowsyTestReadTabs(id<BrowsyWindow>,BrowsyRail *,NSArray *);
static NSDictionary *ordinary(BrowsyRail *rail, SampleTab *tab) {
    for (NSDictionary *row in rail.view[@"tabs"]) {
        if ([row[@"tab"] longLongValue]==tab.uniqueID.longLongValue) return row;
    }
    return nil;
}

static void checkRow(NSDictionary *row, SampleTab *tab, NSString *name, SampleTab *active) {
    NSCAssert([row[@"tab"] isEqual:@(tab.uniqueID.longLongValue)] && [row[@"name"] isEqual:name] &&
              [row[@"active"] isEqual:@(tab==active)] && [row[@"loading"] isEqual:tab.loading],
              @"Wrong order, title or state for %@: %@",name,row);
}

static void measureSwitches(id<BrowsyWindow> window, BrowsyRail *rail, NSArray<SampleTab *> *tabs,
                            void (*record)(NSString *, double)) {
    SampleTab *mail=tabs[3], *calendar=tabs[5], *saved=tabs[7], *page=tabs[95], *other=tabs[96];
    mail.URL=@"https://mail.google.com/mail/u/0/inbox";
    calendar.URL=@"https://calendar.google.com/";
    saved.URL=@"http://localhost:3000/";
    page.URL=@"https://project.invalid/review";
    page.title=@"Review changes";
    page.loading=@NO;
    window.activeTabIndex=@([tabs indexOfObjectIdenticalTo:other]+1);
    BrowsyTestReadTabs(window,rail,tabs);
    NSNumber *revision=rail.revision;
    NSNumber *mailID=rail.view[@"favorites"][0][@"id"], *calendarID=rail.view[@"favorites"][1][@"id"];
    NSCAssert(mailID && calendarID && ![mailID isEqual:calendarID],@"Missing favorite IDs");
    NSMutableArray<SampleTab *> *open=[tabs mutableCopy];
    [open removeObjectsInArray:@[mail,calendar,saved]];

    // Each pair alternates for one warm-up and 40 timed changes. The last
    // pair stays on the same page so only the loading flag changes.
    for (NSArray *pair in @[@[@"ordinarySwitch",page,other],@[@"pinSwitch",mail,calendar],
                             @[@"mixedSwitch",page,mail],@[@"ordinaryLoading",page,page]]) {
        NSString *key=pair[0];
        for (int i=0;i<=40;i++) @autoreleasepool {
            SampleTab *active=pair[1+i%2];
            window.activeTabIndex=@([tabs indexOfObjectIdenticalTo:active]+1);
            if ([key isEqual:@"ordinaryLoading"]) page.loading=@(!page.loading.boolValue);
            double begin=NSProcessInfo.processInfo.systemUptime*1000;
            BOOL requested=BrowsyTestReadTabs(window,rail,tabs);
            double duration=NSProcessInfo.processInfo.systemUptime*1000-begin;
            if (i) {
                record(key,duration);
                record([key stringByAppendingString:@"Requests"],requested);
            }
            NSDictionary *view=rail.view;
            id item=active==mail ? mailID : active==calendar ? calendarID : NSNull.null;
            NSCAssert([rail.revision isEqual:revision] && [view[@"selection"] isEqual:@(active.uniqueID.longLongValue)] &&
                      [view[@"selected_item"] isEqual:item] && [view[@"selected_saved"] isEqual:NSNull.null] &&
                      [view[@"tabs"] count]==open.count,@"Wrong selection or saved revision in %@",key);
            checkRow(view[@"favorites"][0],mail,@"Gmail",active);
            checkRow(view[@"favorites"][1],calendar,@"Calendar",active);
            for (NSUInteger j=0;j<open.count;j++) checkRow(view[@"tabs"][j],open[j],open[j].title,active);
            NSUInteger selected=0;
            for (NSButton *button in [rail valueForKey:@"buttons"]) {
                NSDictionary *row=[button valueForKey:@"item"];
                if (![row[@"active"] boolValue]) continue;
                selected++;
                NSString *name=active==mail ? @"Gmail" : active==calendar ? @"Calendar" : active.title;
                checkRow(row,active,name,active);
                NSCAssert([button.title isEqual:name],@"Stale selected button title");
            }
            NSCAssert(selected==1,@"Expected one selected button in %@",key);
        }
    }

    // Navigating away while switching to a favorite must release its pin.
    window.activeTabIndex=@([tabs indexOfObjectIdenticalTo:mail]+1);
    mail.URL=@"https://project.invalid/messages";
    mail.title=@"Messages";
    BOOL requested=BrowsyTestReadTabs(window,rail,tabs);
    NSCAssert(requested && [rail.revision isEqual:revision] && [rail.view[@"favorites"][0][@"tab"] isEqual:@0] &&
              [rail.view[@"selection"] isEqual:@(mail.uniqueID.longLongValue)] &&
              [rail.view[@"selected_item"] isEqual:NSNull.null],@"Navigation skipped the model or kept a stale pin");
    checkRow(ordinary(rail,mail),mail,mail.title,mail);

    // Selecting a saved row and changing its loading flag must each refresh
    // the saved slice in Rust, even with all URLs and titles unchanged.
    window.activeTabIndex=@([tabs indexOfObjectIdenticalTo:saved]+1);
    for (NSNumber *loading in @[@NO,@YES]) {
        saved.loading=loading;
        requested=BrowsyTestReadTabs(window,rail,tabs);
        NSNumber *slot=rail.view[@"selected_saved"];
        NSCAssert(requested && ![rail.revision isEqual:revision] && [slot isKindOfClass:NSNumber.class] &&
                  [rail.view[@"selection"] isEqual:@(saved.uniqueID.longLongValue)],@"Skipped a saved row change");
        revision=rail.revision;
        NSDictionary *reply=BrowsyRequest(@{@"op":@"rows",@"window":rail.windowID,@"revision":revision,
                                             @"start":slot,@"count":@1});
        NSDictionary *row=[reply[@"rows"] firstObject];
        checkRow(row,saved,@"localhost:3000",saved);
        NSCAssert([rail.view[@"selected_item"] isEqual:row[@"id"]],@"Selected the wrong saved item");
    }
}

// A second copy of a favorite is an ordinary row. Keep the favorite
// loading at the end of the list to exercise tabs after the last open row.
static void checkDuplicateSwitch(id<BrowsyWindow> window, BrowsyRail *rail, NSArray<SampleTab *> *tabs) {
    SampleTab *calendar=tabs[5], *duplicate=tabs[43];
    duplicate.URL=calendar.URL;
    duplicate.title=@"Calendar copy";
    duplicate.loading=@NO;
    window.activeTabIndex=@6;
    BrowsyTestReadTabs(window,rail,tabs);
    NSNumber *pin=rail.view[@"favorites"][1][@"id"];
    for (SampleTab *active in @[duplicate,calendar,duplicate]) {
        window.activeTabIndex=@([tabs indexOfObjectIdenticalTo:active]+1);
        BrowsyTestReadTabs(window,rail,tabs);
        checkRow(rail.view[@"favorites"][1],calendar,@"Calendar",active);
        checkRow(ordinary(rail,duplicate),duplicate,duplicate.title,active);
        NSCAssert([rail.view[@"selected_item"] isEqual:(active==calendar ? pin : NSNull.null)] &&
                  [rail.view[@"selection"] isEqual:@(active.uniqueID.longLongValue)],
                  @"Switching between identical addresses moved the pin");
    }
    duplicate.loading=@YES;
    duplicate.title=@"Second calendar";
    BrowsyTestReadTabs(window,rail,tabs);
    checkRow(ordinary(rail,duplicate),duplicate,duplicate.title,duplicate);
    checkRow(rail.view[@"favorites"][1],calendar,@"Calendar",duplicate);

    NSMutableArray *ordered=[tabs mutableCopy];
    [ordered removeObject:calendar];
    [ordered addObject:calendar];
    window.activeTabIndex=@([ordered indexOfObjectIdenticalTo:duplicate]+1);
    calendar.URL=@"about:blank";
    calendar.loading=@YES;
    BrowsyTestReadTabs(window,rail,ordered);
    checkRow(rail.view[@"favorites"][1],calendar,@"Calendar",duplicate);
    calendar.loading=@NO;
    BOOL requested=BrowsyTestReadTabs(window,rail,ordered);
    NSCAssert(requested && [rail.view[@"selected_item"] isEqual:pin] && !ordinary(rail,duplicate),
              @"A finished blank tab kept the pin instead of the matching live page");
    checkRow(rail.view[@"favorites"][1],duplicate,@"Calendar",duplicate);
    checkRow(ordinary(rail,calendar),calendar,calendar.title,duplicate);
}

void BrowsyMeasureTabUpdates(void (*record)(NSString *, double)) {
    id<BrowsyWindow> window=(id<BrowsyWindow>)[SampleSelection new];
    window.activeTabIndex=@2;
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
    measureSwitches(window,rail,tabs,record);
    checkDuplicateSwitch(window,rail,tabs);
    BrowsyRequest(@{@"op":@"forget",@"window":rail.windowID});
}
