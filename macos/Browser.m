#import "Browser.h"
#import "Welcome.h"
#import <Carbon/Carbon.h>
#import <objc/runtime.h>

extern char *browsy_request(void *sidebar, const void *bytes, size_t size);
extern void browsy_release(char *text);

static void *model;
static BOOL isAgent, quitting, hasVisibleRail, immediate;
static NSMapTable<NSWindow *, BrowsyRail *> *rails;
static NSMapTable<BrowsyRail *, NSArray *> *snapshots;
static NSArray *lastWindows;
static char railKey, shortcutWindowKey;
static void updateSelection(id<BrowsyWindow> win);
#ifdef BROWSY_TEST_BUILD
NSUInteger BrowsyTabCheckCount, BrowsyFrameChecks, BrowsyTabReads;
static NSUInteger viewRequests;
BOOL BrowsyHasSnapshot(BrowsyRail *rail) {
    return rail && [snapshots objectForKey:rail]!=nil;
}
// Recreate a window restored collapsed, before its first sidebar attachment.
BOOL BrowsyDetachCollapsedRail(NSWindow *window) {
    BrowsyRail *rail=[rails objectForKey:window];
    if (!rail.hidden || rail.superview!=window.contentView) return NO;
    [snapshots removeObjectForKey:rail];
    [rails removeObjectForKey:window];
    objc_setAssociatedObject(window.contentView,&railKey,nil,OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    [rail removeFromSuperview];
    return YES;
}
#endif

static NSNumber *numberID(NSString *key) {
    return @(key.longLongValue);
}

static NSDictionary *readReply(char *result) {
    if (!result) return @{@"error":@"Saved pages are unavailable."};
    NSData *reply = [NSData dataWithBytesNoCopy:result length:strlen(result) freeWhenDone:NO];
    NSDictionary *output = [NSJSONSerialization JSONObjectWithData:reply options:0 error:nil];
    browsy_release(result);
    return output ?: @{@"error":@"Could not update the sidebar."};
}

NSDictionary *BrowsyRequest(NSDictionary *command) {
    NSCAssert(NSThread.isMainThread, @"The sidebar is owned by the main thread");
    NSData *bytes = [NSJSONSerialization dataWithJSONObject:command options:0 error:nil];
    return readReply(browsy_request(model,bytes.bytes,bytes.length));
}

BOOL BrowsyIsDesktopSession(void) {
#if defined(BROWSY_BACKGROUND) || defined(BROWSY_VISIBLE_AGENT)
    return NO;
#else
    return !quitting && !isAgent;
#endif
}

BOOL BrowsyCanReadLocalSources(void) {
#ifdef BROWSY_ARC_FIXTURE
    return model && !quitting;  // The test binary substitutes generated files.
#else
    return model && BrowsyIsDesktopSession();
#endif
}

#if !defined(BROWSY_BACKGROUND) || defined(BROWSY_ARC_FIXTURE)
extern void *browsy_import_begin(const void *sidebar);
extern char *browsy_import_review(void *draft, const void *bytes, size_t size);
extern char *browsy_import_accept(void *sidebar, void *draft);
extern void browsy_import_drop(void *draft);

@implementation BrowsyImportDraft {
    void *_draft;
}
- (instancetype)init {
    NSParameterAssert(NSThread.isMainThread);
    if (!(self=[super init]) || !BrowsyCanReadLocalSources()) return nil;
    _draft=browsy_import_begin(model);
    return _draft?self:nil;
}
- (void)dealloc { browsy_import_drop(_draft); }
- (NSDictionary *)review:(NSDictionary *)request {
    NSData *bytes=[NSJSONSerialization dataWithJSONObject:request options:0 error:nil];
    return readReply(browsy_import_review(_draft,bytes.bytes,bytes.length));
}
- (NSString *)accept {
    NSParameterAssert(NSThread.isMainThread);
    if (!BrowsyCanReadLocalSources()) return @"Saved pages are unavailable.";
    NSString *error=readReply(browsy_import_accept(model,_draft))[@"error"];
    if (!error) {
        [snapshots removeAllObjects];
        BrowsyRefresh();
    }
    return error;
}
@end
#endif

void BrowsyAlert(NSString *message) {
#ifdef BROWSY_BACKGROUND
    // No modal error path may try to activate the offscreen helper.
    fprintf(stderr,"Browsy: %s\n",message.UTF8String);
#else
    NSAlert *alert = [NSAlert new];
    alert.messageText = message;
    [alert runModal];
#endif
}

NSString *BrowsyPrompt(NSString *title, NSString *placeholder, NSString *initial, NSString *button) {
#ifdef BROWSY_BACKGROUND
    return nil;
#else
    NSAlert *alert = [NSAlert new];
    alert.messageText = title;
    NSTextField *field = [[NSTextField alloc] initWithFrame:NSMakeRect(0, 0, 290, 26)];
    field.placeholderString = placeholder;
    field.stringValue = initial ?: @"";
    field.bezelStyle = NSTextFieldRoundedBezel;
    field.usesSingleLineMode = YES;
    alert.accessoryView = field;
    [alert addButtonWithTitle:button];
    [alert addButtonWithTitle:@"Cancel"];
    alert.window.initialFirstResponder = field;
    if ([alert runModal] != NSAlertFirstButtonReturn) return nil;
    return [field.stringValue stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
#endif
}

static NSArray<id<BrowsyWindow>> *browserWindows(void) {
    if (quitting || ![NSApp respondsToSelector:@selector(appleScriptWindows)]) return @[];
    return NSApp.appleScriptWindows;
}

id<BrowsyWindow> BrowsyFindWindow(NSNumber *windowID) {
    for (id<BrowsyWindow> win in browserWindows()) {
        if (win.uniqueID.longLongValue == windowID.longLongValue) return win;
    }
    return nil;
}

id<BrowsyTab> BrowsyFindTab(id<BrowsyWindow> window, NSNumber *tabID) {
    if (!tabID.longLongValue) return nil;
    for (id<BrowsyTab> t in window.tabs) {
        if (t.uniqueID.longLongValue == tabID.longLongValue) return t;
    }
    return nil;
}

void BrowsyShowWindow(NSNumber *windowID) {
    NSWindow *window = BrowsyFindWindow(windowID).nativeHandle;
    if (window.isMiniaturized) [window deminiaturize:nil];
    [window makeKeyAndOrderFront:nil];
}

void BrowsyToggleSidebar(NSNumber *windowID) {
    NSWindow *window=BrowsyFindWindow(windowID).nativeHandle;
    SEL action=NSSelectorFromString(@"commandDispatch:");
    if (![window respondsToSelector:action]) return;
    NSMenuItem *command=[[NSMenuItem alloc] initWithTitle:@"" action:action keyEquivalent:@""];
    command.tag=56215; // IDC_TOGGLE_VERTICAL_TABS_EXPANDED
    [NSApp sendAction:action to:window from:command];
}

void BrowsyNewWindow(void) {
    // Chromium provides the default profile, session store and the initial tab.
    (void)[NSClassFromString(@"WindowAppleScript") new];
    BrowsyRefresh();
}

id<BrowsyTab> BrowsyOpen(NSNumber *windowID, NSString *address) {
    id<BrowsyWindow> window = BrowsyFindWindow(windowID);
    if (!window) return nil;
    id<BrowsyTab> tab = [NSClassFromString(@"TabAppleScript") new];
    if (!tab) return nil;
    if (address.length) tab.URL = address;
    [window insertInTabs:tab];
    BrowsyRefresh();
    return tab;
}

void BrowsyShowPage(NSNumber *windowID, NSString *address) {
    id<BrowsyWindow> window=BrowsyFindWindow(windowID);
    NSString *help=[BrowsySettingsURL stringByAppendingString:@"#shortcuts"];
    BOOL settings=[address isEqual:BrowsySettingsURL] || [address isEqual:help];
    BOOL importing=[address hasPrefix:BrowsyImportURL];
    // Manager pages keep searches and details in their URLs. Prefer the
    // requested page, then resume an open subpage in this same window.
    NSString *manager=nil;
    if ([address hasPrefix:@"chrome://"] && [address hasSuffix:@"/"]) manager=address;
    if ([address isEqual:@"chrome://password-manager/settings"]) manager=@"chrome://password-manager/";
    id<BrowsyTab> existing=nil;
    for (id<BrowsyTab> tab in window.tabs) {
        NSString *current=tab.URL;
        if ([current isEqual:address]) {
            existing=tab;
            break;
        }
        if (!existing && ((manager && [current hasPrefix:manager]) ||
            (importing && ([current isEqual:BrowsyImportURL] ||
                [current hasPrefix:[BrowsyImportURL stringByAppendingString:@"#"]])) ||
            (settings && ([current isEqual:BrowsySettingsURL] || [current isEqual:help])))) existing=tab;
    }
    if (existing) {
        BrowsySelectTab(window,existing);
        // A same-page fragment change switches the instructions without
        // duplicating the tab or throwing away a cookie selection.
        if ((settings || (importing && ![address isEqual:BrowsyImportURL])) &&
            ![existing.URL isEqual:address]) existing.URL=address;
        return;
    }
    BrowsyOpen(windowID,address);
}

void BrowsyClose(NSNumber *windowID, NSNumber *tabID) {
    id<BrowsyWindow> window = BrowsyFindWindow(windowID);
    int index = 0;
    for (id<BrowsyTab> t in window.tabs) {
        if (t.uniqueID.longLongValue == tabID.longLongValue) {
            [window removeFromTabsAtIndex:index];
            break;
        }
        index++;
    }
    // The last tab may have taken the window with it. Reacquire the
    // survivor before reading selection or drawing its closed shortcuts.
    updateSelection(BrowsyFindWindow(windowID));
}

// Use Chromium's move commands so a drag changes the actual tab strip and
// session. They operate on the selection and use one-based activeTabIndex.
BOOL BrowsyMoveTab(NSNumber *windowID, NSNumber *tabID, NSNumber *targetID, BOOL after) {
    id<BrowsyWindow> window=BrowsyFindWindow(windowID);
    NSWindow *native=window.nativeHandle;
    SEL action=NSSelectorFromString(@"commandDispatch:");
    if (!native || ![native respondsToSelector:action]) return NO;
    NSArray<id<BrowsyTab>> *tabs=window.tabs;
    NSInteger from=-1, to=-1;
    for (NSUInteger i=0; i<tabs.count; ++i) {
        long long identifier=tabs[i].uniqueID.longLongValue;
        if (identifier==tabID.longLongValue) from=i;
        if (identifier==targetID.longLongValue) to=i;
    }
    if (from<0 || to<0 || from==to) return NO;
    NSInteger goal=to+(after ? 1 : 0)-(from<to ? 1 : 0);
    if (goal==from) return YES;
    NSInteger step=goal>from ? 1 : -1;
    NSMenuItem *move=[[NSMenuItem alloc] initWithTitle:@"" action:action keyEquivalent:@""];
    // IDC_MOVE_TAB_NEXT / IDC_MOVE_TAB_PREVIOUS in chrome/app/chrome_command_ids.h
    move.tag=step>0 ? 34032 : 34033;
    id<BrowsyTab> original=window.activeTab;
    BOOL restore=original.uniqueID.longLongValue!=tabID.longLongValue;
    if (restore) window.activeTab=tabs[from];
    NSInteger position=from;
    while (position!=goal && window.activeTab.uniqueID.longLongValue==tabID.longLongValue) {
        if (![NSApp sendAction:action to:native from:move]) break;
        // Stop immediately if Chromium rejects a move at a pinned boundary.
        NSInteger moved=window.activeTabIndex.integerValue-1;
        if (moved!=position+step) break;
        position=moved;
    }
    if (restore && original) window.activeTab=original;
    BrowsyRefresh();
    return position==goal;
}

// Chromium normally treats the entire tab strip as a draggable window area.
// Give *only our own content view instances* a subclass routing the reserved
// rail rectangle to AppKit. Every other hit goes to the framework unchanged.
static NSView *(*engineHit)(NSView *, SEL, NSPoint);
static NSArray *(*engineChildren)(NSView *, SEL);
static void (*engineAdded)(NSView *, SEL, NSView *);
static Class hostClass;

static NSView *hit(NSView *view, SEL selector, NSPoint point) {
    BrowsyRail *rail = objc_getAssociatedObject(view, &railKey);
    if (rail && !rail.hidden) {
        NSPoint local = [view convertPoint:point fromView:view.superview];
        if (NSPointInRect(local, rail.frame)) {
            NSView *child = [rail hitTest:local];
            if (child) return child;
        }
    }
    return engineHit(view, selector, point);
}

static NSArray *children(NSView *view, SEL selector) {
    NSArray *original = engineChildren(view, selector) ?: @[];
    BrowsyRail *rail = objc_getAssociatedObject(view, &railKey);
    if (!rail || rail.hidden || [original containsObject:rail]) return original;
    return [original arrayByAddingObject:rail];
}

static void added(NSView *view, SEL selector, NSView *child) {
    engineAdded(view,selector,child);
    // A menu command or extension can replace the page with one of exactly
    // the same size. Even an inactive window needs the new selection. Read
    // the tabs after Chromium finishes attaching the new page.
    if ([child isKindOfClass:NSClassFromString(@"WebContentsViewCocoa")]) BrowsyRefresh();
}

static BOOL attach(NSView *view, BrowsyRail *rail) {
    Class base = NSClassFromString(@"BridgedContentView");
    if (!base || (object_getClass(view) != base && object_getClass(view) != hostClass)) return NO;
    if (!hostClass) {
        Method mouse = class_getInstanceMethod(base,@selector(hitTest:));
        Method ax = class_getInstanceMethod(base,@selector(accessibilityChildren));
        Method add = class_getInstanceMethod(base,@selector(didAddSubview:));
        if (!mouse || !ax || !add) return NO;
        Class cls = objc_allocateClassPair(base, "BrowsyContentView", 0);
        if (!cls) return NO;
        engineHit = (void *)method_getImplementation(mouse);
        engineChildren = (void *)method_getImplementation(ax);
        engineAdded = (void *)method_getImplementation(add);
        class_addMethod(cls, @selector(hitTest:), (IMP)hit, method_getTypeEncoding(mouse));
        class_addMethod(cls, @selector(accessibilityChildren), (IMP)children, method_getTypeEncoding(ax));
        class_addMethod(cls, @selector(didAddSubview:), (IMP)added, method_getTypeEncoding(add));
        objc_registerClassPair(cls);
        hostClass = cls;
    }
    if (object_getClass(view) != hostClass) object_setClass(view,hostClass);
    objc_setAssociatedObject(view,&railKey,rail,OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    [view addSubview:rail positioned:NSWindowAbove relativeTo:nil];
    return YES;
}

// The framework does all web content sizing, split views, DevTools and full
// screen transitions. Follow the actual content edge, including user resizes.
static NSRect railFrame(NSWindow *window) {
#ifdef BROWSY_TEST_BUILD
    BrowsyFrameChecks++;
#endif
    NSView *host = window.contentView;
    CGFloat left = NSWidth(host.bounds), top = 0;
    for (NSView *v in host.subviews) {
        if (v.hidden || NSWidth(v.frame) < 1 || NSHeight(v.frame) < 1) continue;
        if (![v isKindOfClass:NSClassFromString(@"WebContentsViewCocoa")]) continue;
        left = MIN(left, NSMinX(v.frame));
        top = MAX(top, NSMaxY(v.frame));
    }
    // At the drag minimum Chromium leaves 114 points plus a separator.
    // A restored strip may also be wider than the current drag maximum.
    if (left < 115 || left >= NSWidth(window.frame) || top < 80) return NSZeroRect;
    // The bookmarks bar and infobars only inset the page. They must not
    // shift the sidebar or expose a second tab list.
    CGFloat contentTop = NSMaxY(window.contentLayoutRect);
#ifdef BROWSY_BACKGROUND
    // A virtual resize changes the window and web view immediately, but
    // leaves the backing view at its launch size. The layout rect can still
    // describe the previous window when we receive the only resize event.
    if (NSHeight(host.bounds)!=NSHeight(window.frame)) contentTop=0;
#endif
    if (contentTop > 0 && contentTop < NSHeight(host.bounds)-24)
        top = MAX(top, contentTop-1);
    // Chromium's resize handle occupies all four points before the page.
    return NSMakeRect(0,0,left-4,top);
}

NSNumber *BrowsyCurrentWindowID(void) {
    // A restored collapsed window may never have constructed a sidebar.
    // Look up the browser directly, without routing into a private window.
    NSWindow *main=NSApp.mainWindow;
    NSArray *ordered=main ? @[main] : NSApp.orderedWindows;
    NSArray<id<BrowsyWindow>> *windows=browserWindows();
    for (NSWindow *native in ordered) {
        for (id<BrowsyWindow> win in windows) {
            if ([win.mode isEqual:@"normal"] && win.nativeHandle==native)
                return numberID(win.uniqueID);
        }
    }
    return nil;
}

// Ordinary rows follow the snapshot in order, omitting tabs bound to saved
// links. Only Rust can change a saved row's loading state. Match by tab ID
// because two pages can have the same URL but different names and states.
static NSDictionary *updateTabLabels(BrowsyRail *rail, NSArray *previous, NSArray *latest) {
    NSArray *rows=rail.view[@"tabs"];
    if (!rail.revision || !rows) return nil;
    NSMutableArray *changed=nil;
    NSUInteger next=0;
    for (NSUInteger i=0;i<latest.count;i++) {
        NSDictionary *row=next<rows.count ? rows[next] : nil;
        NSDictionary *before=previous[i], *after=latest[i];
        if (![row[@"tab"] isEqual:before[@"tab"]]) {
            // A saved link keeps its own title, even as the page changes.
            if (before!=after && ![before[@"loading"] isEqual:after[@"loading"]]) return nil;
            continue;
        }
        if (before!=after) {
            NSMutableDictionary *item=[row mutableCopy];
            if (![before[@"name"] isEqual:after[@"name"]]) {
                // Preserve Rust's display name for blank and internal titles.
                NSString *url=row[@"url"], *name=after[@"name"];
                if ((![url hasPrefix:@"https://"] && ![url hasPrefix:@"http://"]) ||
                    [name rangeOfCharacterFromSet:NSCharacterSet.alphanumericCharacterSet].location==NSNotFound ||
                    ![name canBeConvertedToEncoding:NSUTF8StringEncoding]) return nil;
                item[@"name"]=name;
            }
            item[@"loading"]=after[@"loading"];
            if (!changed) changed=[rows mutableCopy];
            changed[next]=item;
        }
        next++;
    }
    if (next!=rows.count) return nil;
    NSMutableDictionary *reply=[rail.view mutableCopy];
    if (changed) reply[@"tabs"]=changed;
    reply[@"revision"]=rail.revision;
    return reply;
}

// Rust knows whether selecting another tab can change a binding. In a
// stable view, switching between ordinary rows and pins only moves the
// highlight. A move into or out of the saved tree still goes through Rust
// so a collapsed folder can show its active child.
static NSDictionary *moveHighlight(BrowsyRail *rail, NSNumber *target) {
    NSDictionary *view=rail.view;
    NSNumber *from=view[@"selection"];
    if (!rail.revision || ![view[@"stable_selection"] boolValue] || !target.longLongValue ||
        !from.longLongValue || [from isEqual:target] || view[@"selected_saved"]!=NSNull.null) return nil;
    NSMutableDictionary *reply=[view mutableCopy];
    BOOL entered=NO, left=NO;
    for (NSString *group in @[@"favorites",@"tabs"]) {
        NSArray *rows=view[group];
        NSMutableArray *changed=nil;
        for (NSUInteger i=0;i<rows.count;i++) {
            NSDictionary *row=rows[i];
            NSNumber *tab=row[@"tab"];
            BOOL selected=[tab isEqual:target];
            if (!selected && ![tab isEqual:from]) continue;
            if ([row[@"active"] boolValue]==selected) return nil;
            if (selected) {
                entered=YES;
                reply[@"selected_item"]=[row[@"id"] longLongValue] ? row[@"id"] : NSNull.null;
            } else left=YES;
            if (!changed) changed=[rows mutableCopy];
            NSMutableDictionary *item=[row mutableCopy];
            item[@"active"]=@(selected);
            changed[i]=item;
        }
        if (changed) reply[group]=changed;
        if (entered && left) break;
    }
    if (!entered || !left) return nil;
    reply[@"selection"]=target;
    reply[@"revision"]=rail.revision;
    return reply;
}

static NSDictionary *readTabs(id<BrowsyWindow> win, BrowsyRail *rail, NSArray<id<BrowsyTab>> *live) {
    NSArray<NSDictionary *> *previous=rail ? [snapshots objectForKey:rail] : nil;
#ifdef BROWSY_TEST_BUILD
    BrowsyTabReads+=live.count;
#endif
    NSUInteger active=win.activeTabIndex.unsignedIntegerValue;
    BOOL sameCount=previous && previous.count==live.count;
    BOOL samePages=sameCount, selectionChanged=NO, labelsChanged=NO;
    // Window notifications can arrive for every frame. Allocate a snapshot
    // only if a tab changed, and reuse unchanged rows in the common case.
    NSMutableArray *edits=sameCount ? nil : [NSMutableArray arrayWithCapacity:live.count];
    for (NSUInteger i=0;i<live.count;++i) {
        id<BrowsyTab> tab=live[i];
        long long identifier=tab.uniqueID.longLongValue;
        NSString *name=rail ? tab.title ?: @"" : @"", *url=tab.URL ?: @"";
        BOOL selected=active==i+1,loading=tab.loading.boolValue;
        if (sameCount) {
            NSDictionary *row=previous[i];
            if ([row[@"tab"] longLongValue]==identifier && [row[@"url"] isEqualToString:url]) {
                BOOL moved=[row[@"active"] boolValue]!=selected;
                BOOL changed=[row[@"loading"] boolValue]!=loading || ![row[@"name"] isEqualToString:name];
                if (!moved && !changed) continue;
                selectionChanged|=moved;
                labelsChanged|=changed;
            } else samePages=NO;
            if (!edits) edits=[previous mutableCopy];
        }
        edits[i]=@{@"tab":@(identifier),@"name":name,@"url":url,
                   @"loading":@(loading),@"active":@(selected)};
    }
    if (!edits) {
        [rail updateWindows:lastWindows];
        return nil;
    }
    if (!rail) {
        return BrowsyRequest(@{@"op":@"shortcuts",@"window":numberID(win.uniqueID),@"tabs":edits});
    }
    // Library and binding edits invalidate the snapshot. Leave navigation,
    // reordered tabs and combined selection and loading changes to Rust.
    NSDictionary *response=nil;
    if (samePages && !selectionChanged) response=updateTabLabels(rail,previous,edits);
    else if (samePages && !labelsChanged && active && active<=edits.count)
        response=moveHighlight(rail,edits[active-1][@"tab"]);
    if (!response) {
#ifdef BROWSY_TEST_BUILD
        viewRequests++;
#endif
        response=BrowsyRequest(@{@"op":@"view",@"window":rail.windowID,@"tabs":edits,
                                 @"revision":rail.revision ?: @0});
    }
    if (response[@"error"]) {
        rail.hidden = YES;
    } else {
        [snapshots setObject:edits forKey:rail];
        [rail update:response windows:lastWindows];
    }
    return response;
}

#ifdef BROWSY_TEST_BUILD
BOOL BrowsyTestReadTabs(id<BrowsyWindow> win, BrowsyRail *rail, NSArray *live) {
    NSUInteger before=viewRequests;
    readTabs(win,rail,live);
    return viewRequests!=before;
}
#endif

static BOOL refreshTabs(id<BrowsyWindow> win, BrowsyRail *rail) {
    return readTabs(win,rail,win.tabs)!=nil;
}

// Match the same top row and keypad positions as Chromium. Keep zoom reset,
// modified shortcuts, private windows and panels on their native paths.
BOOL BrowsyHandleNumberKey(NSEvent *event) {
    const NSEventModifierFlags mask=NSEventModifierFlagCommand|NSEventModifierFlagControl|
        NSEventModifierFlagShift|NSEventModifierFlagOption|NSEventModifierFlagFunction;
    if (!model || quitting || event.type!=NSEventTypeKeyDown ||
        (event.modifierFlags & mask)!=NSEventModifierFlagCommand) return NO;
    NSUInteger digit;
    switch (event.keyCode) {
        case kVK_ANSI_1: case kVK_ANSI_Keypad1: digit=1; break;
        case kVK_ANSI_2: case kVK_ANSI_Keypad2: digit=2; break;
        case kVK_ANSI_3: case kVK_ANSI_Keypad3: digit=3; break;
        case kVK_ANSI_4: case kVK_ANSI_Keypad4: digit=4; break;
        case kVK_ANSI_5: case kVK_ANSI_Keypad5: digit=5; break;
        case kVK_ANSI_6: case kVK_ANSI_Keypad6: digit=6; break;
        case kVK_ANSI_7: case kVK_ANSI_Keypad7: digit=7; break;
        case kVK_ANSI_8: case kVK_ANSI_Keypad8: digit=8; break;
        case kVK_ANSI_9: case kVK_ANSI_Keypad9: digit=9; break;
        default: return NO;
    }
    NSWindow *native=event.window ?: NSApp.keyWindow;
    if (!native || native.attachedSheet || NSApp.modalWindow) return NO;
    for (id<BrowsyWindow> win in browserWindows()) {
        if (win.nativeHandle!=native || ![win.mode isEqual:@"normal"]) continue;
        BrowsyRail *rail=[rails objectForKey:native];
        if (!rail || rail.hidden || rail.superview!=native.contentView) {
            // Hidden shortcuts can rebind a tab even if its final URL and
            // selection match the last paint. Reconcile once on expansion.
            if (rail) [snapshots removeObjectForKey:rail];
            else if (!objc_getAssociatedObject(native,&shortcutWindowKey)) {
                // Restored windows can close before their first expansion.
                objc_setAssociatedObject(native,&shortcutWindowKey,numberID(win.uniqueID),
                                         OBJC_ASSOCIATION_RETAIN_NONATOMIC);
            }
            rail=nil;
        }
        NSArray *live=win.tabs;
        NSDictionary *view=readTabs(win,rail,live) ?: rail.view;
        return BrowsySelectNumber(win,live,view,digit);
    }
    return NO;
}

NSNumber *BrowsyResolveTab(id<BrowsyWindow> win, BrowsyRail *rail, NSDictionary *row) {
    // A saved link can gain or lose a tab before the next drawing pass.
    // Trust live tab IDs directly. For changed snapshots ask the model by
    // saved ID, since the new selection may have scrolled the button away.
    NSNumber *link=row[@"id"];
    if (!link.longLongValue || !win || !rail || quitting || !refreshTabs(win,rail)) return row[@"tab"];
    return BrowsyRequest(@{@"op":@"bound_tab",@"window":rail.windowID,@"id":link})[@"tab"];
}

static void updateSelection(id<BrowsyWindow> win) {
    NSWindow *native=win.nativeHandle;
    BrowsyRail *rail=native ? [rails objectForKey:native] : nil;
    if (rail && !rail.hidden && !quitting) refreshTabs(win,rail);
    else BrowsyRefresh();
}

void BrowsySelectTab(id<BrowsyWindow> win, id<BrowsyTab> tab) {
    win.activeTab=tab;
    // Chromium settles the selection before returning. Read it back now so
    // AppKit can draw the correct highlight in the same event as the click.
    updateSelection(win);
}

// Only skip windows explicitly identified by Chromium. A new window can
// send layout notifications before it appears in the browser window list.
static NSHashTable<NSWindow *> *excludedWindows;
static BOOL mayHaveSidebar(NSWindow *window) {
    return [window isKindOfClass:NSClassFromString(@"BrowserNativeWidgetWindow")] &&
           ![excludedWindows containsObject:window];
}

static void refreshNow(void) {
    if (quitting || !NSApp.isRunning) return;
    BrowsySetupMenu();
    if (!model) return;
    NSMutableArray<NSDictionary *> *windows = [NSMutableArray array];
    NSMutableArray<id<BrowsyWindow>> *normal = [NSMutableArray array];
    [excludedWindows removeAllObjects];
    for (id<BrowsyWindow> win in browserWindows()) {
        if (![win respondsToSelector:@selector(nativeHandle)]) continue;
        NSString *mode=win.mode;
        if (!mode.length) continue;
        NSWindow *native=win.nativeHandle;
        if (![native isKindOfClass:NSClassFromString(@"BrowserNativeWidgetWindow")]) continue;
        if (![mode isEqual:@"normal"]) {
            if (!excludedWindows) excludedWindows=[NSHashTable weakObjectsHashTable];
            [excludedWindows addObject:native];
            continue;
        }
        [normal addObject:win];
        [windows addObject:@{@"window":numberID(win.uniqueID),@"name":win.givenName ?: @""}];
    }
    [windows sortUsingDescriptors:@[[NSSortDescriptor sortDescriptorWithKey:@"window" ascending:YES]]];
    if (![lastWindows isEqual:windows]) lastWindows = [windows copy];
    BOOL visible=NO;
    for (id<BrowsyWindow> win in normal) {
        NSWindow *native = win.nativeHandle;
        if (native.isMiniaturized || !native.isVisible) continue;
        BrowsyRail *rail = [rails objectForKey:native];
        NSRect frame = railFrame(native);
        if (NSIsEmptyRect(frame)) {
            if (rail && !rail.hidden) rail.hidden = YES;
            continue;
        }
        if (!rail || native.contentView != rail.superview) {
            rail = [[BrowsyRail alloc] initWithFrame:frame];
            rail.windowID = numberID(win.uniqueID);
            rail.agent = isAgent;
            if (!attach(native.contentView,rail)) continue;
            [rails setObject:rail forKey:native];
        }
        [rail fitFrame:frame pageWidth:NSWidth(native.frame)-NSMaxX(frame)-4];
        if (rail.hidden) rail.hidden = NO;
        refreshTabs(win,rail);
        if (!rail.hidden) visible=YES;
    }
    hasVisibleRail=visible;
}

#if !defined(BROWSY_BACKGROUND) || defined(BROWSY_ARC_FIXTURE)
static void revealWhenReady(NSNumber *windowID, NSNumber *folder, NSUInteger attempt) {
    id<BrowsyWindow> win=BrowsyFindWindow(windowID);
    NSWindow *window=win.nativeHandle;
    if (![win.mode isEqual:@"normal"] || !BrowsyCanReadLocalSources()) return;
#ifndef BROWSY_BACKGROUND
    if (attempt && (!NSApp.active || !window.keyWindow)) return;
#endif
    // An expanded strip can take a few frames to reach its minimum width.
    // Toggle once, only in response to the user's Show in Sidebar click.
    if (NSIsEmptyRect(railFrame(window))) {
        if (!attempt) BrowsyToggleSidebar(windowID);
        if (attempt<25) {
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW,40*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
                revealWhenReady(windowID,folder,attempt+1);
            });
        }
        return;
    }
    NSDictionary *response=BrowsyRequest(@{@"op":@"reveal",@"id":folder});
    if (response[@"error"]) { BrowsyAlert(response[@"error"]);return; }
    [snapshots removeAllObjects];
    refreshNow();
    [[rails objectForKey:window] showSavedIndex:[response[@"index"] unsignedIntegerValue]];
}

void BrowsyRevealImport(NSNumber *windowID, NSNumber *folder) {
    if (windowID && folder) revealWhenReady(windowID,folder,0);
}
#endif

static void schedule(int milliseconds) {
    // Window update notifications are noisy. Coalesce them, but never leave a
    // click or resize behind their timer. A later notification can reuse the
    // same timer if the user action has already been painted.
    static BOOL deferred, timerPending;
    if (quitting || immediate) return;
    if (!milliseconds) {
        immediate=YES;
        deferred=NO;
        dispatch_async(dispatch_get_main_queue(),^{
            immediate=NO;
            refreshNow();
        });
    } else {
        deferred=YES;
        if (timerPending) return;
        timerPending=YES;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW,milliseconds*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
            timerPending=NO;
            if (!deferred) return;
            deferred=NO;
            refreshNow();
        });
    }
}

// Chromium and AppKit can both notify us for the same frame. An ordinary
// drag only moves this sidebar. Leave any pending full update intact so a
// simultaneous tab change or window rename still reaches all sidebars.
static void scheduleLayout(NSWindow *window) {
    if (!model || quitting || immediate || !mayHaveSidebar(window)) return;
    static NSMutableSet<NSWindow *> *pending;
    if (pending) {
        [pending addObject:window];
        return;
    }
    pending=[NSMutableSet setWithObject:window];
    dispatch_async(dispatch_get_main_queue(),^{
        NSSet<NSWindow *> *windows=pending;
        pending=nil;
        if (quitting || immediate) return;
        for (NSWindow *native in windows) {
            if (native.isMiniaturized || !native.isVisible) continue;
            BrowsyRail *rail=[rails objectForKey:native];
            NSRect frame=railFrame(native);
            // A window restored collapsed has no sidebar until first expansion.
            if (!rail && NSIsEmptyRect(frame)) continue;
            // Attachment, collapse and expansion also change which windows
            // need tab updates. Keep those transitions on the full path.
            if (!rail || rail.superview!=native.contentView || rail.hidden!=NSIsEmptyRect(frame)) {
                refreshNow();
                return;
            }
            if (!rail.hidden) [rail fitFrame:frame pageWidth:NSWidth(native.frame)-NSMaxX(frame)-4];
        }
    });
}

void BrowsyRefresh(void) {
    schedule(0);
}

void BrowsyEdit(NSDictionary *command) {
    NSDictionary *response = BrowsyRequest(command);
    if (response[@"error"]) {
        BrowsyAlert(response[@"error"]);
        return;
    }
    // A binding changes which live tab a saved page selects in one window.
    // Edits to the library itself change the view in every window.
    if ([command[@"op"] isEqual:@"bind"]) {
        for (BrowsyRail *rail in rails.objectEnumerator) {
            if ([rail.windowID isEqual:command[@"window"]]) {
                [snapshots removeObjectForKey:rail];
                break;
            }
        }
    } else {
        [snapshots removeAllObjects];
    }
    BrowsyRefresh();
}

// Background tabs and same-document navigations may change without
// an AppKit notification. Coalesce changes after main-loop activity.
static void watchTabChanges(void) {
    // Use a single run-loop timer. Its own wake must not schedule another
    // check when Chromium has no further work.
    static BOOL pending, checked;
    CFRunLoopObserverRef observer=CFRunLoopObserverCreateWithHandler(NULL,
        kCFRunLoopBeforeWaiting, true, 0, ^(CFRunLoopObserverRef source,CFRunLoopActivity activity) {
            if (checked) {checked=NO;return;}
            // The map also retains entries for collapsed and minimized
            // windows. Frame and window notifications resume observation.
            if (pending || quitting || !hasVisibleRail || NSApp.hidden) return;
            pending=YES;
            NSTimer *timer=[NSTimer scheduledTimerWithTimeInterval:0.2 repeats:NO block:^(NSTimer *timer) {
                pending=NO;
                checked=YES;
                if (quitting || !hasVisibleRail || NSApp.hidden) return;
#ifdef BROWSY_TEST_BUILD
                BrowsyTabCheckCount++;
#endif
                refreshNow();
            }];
            timer.tolerance=0.04;
        });
    CFRunLoopAddObserver(CFRunLoopGetMain(),observer,kCFRunLoopDefaultMode);
    CFRelease(observer);
}

void BrowsyInstall(void *sidebar, BOOL agent) {
    model = sidebar;
    isAgent = agent;
    rails = [NSMapTable weakToWeakObjectsMapTable];
    snapshots = [NSMapTable weakToStrongObjectsMapTable];
    if (model) watchTabChanges();
    NSNotificationCenter *events = NSNotificationCenter.defaultCenter;
    // Chromium creates its NSApplication subclass during startup. Install
    // the app-local monitor only once that process has finished.
    if (model) [events addObserverForName:NSApplicationDidFinishLaunchingNotification object:nil queue:nil
        usingBlock:^(NSNotification *note) {
            [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown handler:^NSEvent *(NSEvent *event) {
                return BrowsyHandleNumberKey(event) ? nil : event;
            }];
        }];
    [events addObserverForName:NSApplicationWillTerminateNotification object:nil queue:nil usingBlock:^(NSNotification *note) {
        quitting = YES;
        for (BrowsyRail *rail in rails.objectEnumerator) [rail removeFromSuperview];
        [rails removeAllObjects];
    }];
    [events addObserverForName:NSWindowWillCloseNotification object:nil queue:nil usingBlock:^(NSNotification *note) {
        BrowsyRail *rail = [rails objectForKey:note.object];
        NSNumber *windowID=rail.windowID ?: objc_getAssociatedObject(note.object,&shortcutWindowKey);
        if (windowID && !quitting) {
            BrowsyRequest(@{@"op":@"forget",@"window":windowID});
            objc_setAssociatedObject(note.object,&shortcutWindowKey,nil,OBJC_ASSOCIATION_RETAIN_NONATOMIC);
            if (rail) [snapshots removeObjectForKey:rail];
            [rails removeObjectForKey:note.object];
            schedule(30);
        }
    }];
    for (NSString *name in @[NSWindowDidBecomeMainNotification,
                             NSWindowDidEndLiveResizeNotification,NSWindowDidDeminiaturizeNotification,
                             NSWindowDidMiniaturizeNotification,NSApplicationDidUnhideNotification,
                             NSApplicationDidFinishLaunchingNotification,NSWindowDidExitFullScreenNotification,
                             NSWindowDidEnterFullScreenNotification]) {
        [events addObserverForName:name object:nil queue:nil usingBlock:^(NSNotification *n){schedule(0);}];
    }
    [events addObserverForName:NSWindowDidResizeNotification object:nil queue:nil usingBlock:^(NSNotification *n) {
        scheduleLayout(n.object);
    }];
    [events addObserverForName:NSViewFrameDidChangeNotification object:nil queue:nil usingBlock:^(NSNotification *n) {
        if ([n.object isKindOfClass:NSClassFromString(@"WebContentsViewCocoa")])
            scheduleLayout([(NSView *)n.object window]);
    }];
    [events addObserverForName:NSWindowDidUpdateNotification object:nil queue:nil usingBlock:^(NSNotification *n){
        if (mayHaveSidebar(n.object)) schedule(36);
    }];
    schedule(0);
}
