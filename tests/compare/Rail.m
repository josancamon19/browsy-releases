// The page viewport alone cannot tell Browsy's sidebar from the engine strip.
#if !defined(BROWSY_BACKGROUND) || !defined(BROWSY_COMPARE_TABS)
#error Sidebar checks require the isolated four-tab comparison
#endif
#import "Browser.h"
#include <unistd.h>

static BOOL matchesSidebar(void) {
    NSArray<id<BrowsyWindow>> *windows=NSApp.appleScriptWindows;
    if (windows.count!=1) return NO;
    id<BrowsyWindow> win=windows.firstObject;
    NSWindow *native=win.nativeHandle;
    BrowsyRail *rail=nil;
    for (NSView *view in native.contentView.subviews) {
        if ([view isKindOfClass:BrowsyRail.class] && !view.isHiddenOrHasHiddenAncestor &&
            !NSIsEmptyRect(view.visibleRect)) {
            rail=(BrowsyRail *)view;
            break;
        }
    }
    if (!rail || rail.windowID.longLongValue!=win.uniqueID.longLongValue) return NO;
    NSArray<id<BrowsyTab>> *tabs=win.tabs;
    NSMutableSet *titles=[NSMutableSet setWithArray:@[@"inbox",@"calendar",@"chat",@"editor"]];
    if (tabs.count!=titles.count || ![win.activeTab.title isEqual:@"editor"]) return NO;
    // Inspect the actual buttons in tab order, without refreshing the model.
    NSUInteger index=0;
    for (NSButton *row in [rail valueForKey:@"buttons"]) {
        if (![[row valueForKey:@"kind"] isEqual:@"tab"]) continue;
        if (index>=tabs.count || row.window!=native || row.isHiddenOrHasHiddenAncestor ||
            NSIsEmptyRect(row.visibleRect)) return NO;
        id<BrowsyTab> tab=tabs[index++];
        NSDictionary *item=[row valueForKey:@"item"];
        if (![titles containsObject:row.title] || ![row.title isEqual:tab.title] ||
            [item[@"tab"] longLongValue]!=tab.uniqueID.longLongValue || ![item[@"url"] isEqual:tab.URL] ||
            [item[@"active"] boolValue]!=[row.title isEqual:@"editor"]) return NO;
        [titles removeObject:row.title];
    }
    return titles.count==0;
}

void BrowsyCheckRailOnSignal(void) {
    // Wait for Chromium's first fork before starting the dispatch source.
    [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidFinishLaunchingNotification
        object:nil queue:nil usingBlock:^(NSNotification *note) {
            static dispatch_source_t input;
            input=dispatch_source_create(DISPATCH_SOURCE_TYPE_READ,STDIN_FILENO,0,dispatch_get_main_queue());
            dispatch_source_set_event_handler(input,^{
                dispatch_source_cancel(input);
                char command;
                if (read(STDIN_FILENO,&command,1)!=1) return;
                fputs(command=='r' && matchesSidebar() ? "BROWSY_RAIL_OK\n" : "BROWSY_RAIL_FAIL\n",stderr);
                fflush(stderr);
            });
            dispatch_resume(input);
        }];
}
