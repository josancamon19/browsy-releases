// Compiled only into a disposable test bundle. These exercise Browsy controls
// in-process, without permission to control the user's desktop or other apps.
#import "Browser.h"
#import "Welcome.h"
#import "ImportRoot.h"
#import <objc/runtime.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

static NSString *result, *url;
static NSNumber *first, *second, *savedTab, *watchTab, *homeID;
static NSNumber *homeParent, *projectID, *projectTab, *projectCopy;
static NSMutableString *logText;
static __weak NSButton *originalCode;
static BrowsyRail *closingRail;
extern BOOL BrowsyHasSnapshot(BrowsyRail *rail);
extern NSString *BrowsyCheckPasskeys(void);
extern NSString *BrowsyCheckMediaPanel(NSMenu *app,NSData *(^render)(NSView *));
static int step, tries;
static CGFloat expandedLeft;
static NSURL *exportFile;
static enum { ExportFile, ArcBackup, LocalProfile } importSource;
static BOOL sawRestoredSelection;
static BOOL selectedOnNextTurn;
static NSNumber *menuSelection;
static BOOL menuUpdated;
static int addressStage;
static NSDictionary *tabsBeforeRename;
static int resizeStep;

NSURL *BrowsyLocalSource(BOOL chrome) {
    NSURL *root=fixtureRoot(exportFile.URLByDeletingLastPathComponent);
    return [root URLByAppendingPathComponent:chrome?@"Chrome":@"StorableSidebar.json"];
}

NSURL *BrowsySelectExport(NSOpenPanel *panel) {
    if (panel.allowsMultipleSelection || panel.canChooseDirectories ||
        ![panel.prompt isEqual:@"Review"] || !panel.allowedContentTypes.count) return nil;
    if ([panel.title isEqual:@"Import Chrome bookmarks"]) {
        if (![panel.allowedContentTypes isEqual:@[UTTypeHTML]]) return nil;
        return [exportFile.URLByDeletingLastPathComponent URLByAppendingPathComponent:@"Chrome Bookmarks.html"];
    }
    UTType *markdown=[UTType typeWithFilenameExtension:@"md"] ?: UTTypePlainText;
    if (![panel.allowedContentTypes containsObject:markdown] ||
        ![panel.allowedContentTypes containsObject:UTTypeHTML]) return nil;
    if (importSource==ArcBackup) {
        if (![panel.allowedContentTypes containsObject:UTTypeJSON]) return nil;
        return [exportFile.URLByDeletingLastPathComponent URLByAppendingPathComponent:@"StorableSidebar.2026-01-02-03-04-05-006.JSON"];
    }
    return exportFile;
}

static NSView *importView(NSView *view,NSString *name,BOOL text) {
    if (text ? ([view isKindOfClass:NSTextField.class] && [[(NSTextField *)view stringValue] containsString:name]) :
        [view.identifier isEqual:name]) return view;
    for (NSView *child in view.subviews) {
        NSView *match=importView(child,name,text);
        if (match) return match;
    }
    return nil;
}

typedef enum { Waiting, Imported, Failed } ImportState;

// Let the same serial background reader run between ticks as in the app.
// Only file selection is substituted. A cancelled draft must leave no trace.
static ImportState importAfterCancel(BOOL chrome) {
    static enum { Open, Choose, Review } phase;
    static BOOL cancelled;
    static NSData *prior;
    NSURL *shelf=[exportFile.URLByDeletingLastPathComponent URLByAppendingPathComponent:@"Sidebar.json"];
    BrowsyWelcomePanel *panel=BrowsyOffscreenImport();
    if (NSApp.active || panel.visible) return Failed;
    if (phase==Open) {
        NSString *title=chrome?@"Import Chrome Bookmarks…":@"Import Arc Tabs and Folders…";
        NSMenuItem *item=[[NSApp.mainMenu itemAtIndex:1].submenu itemWithTitle:title];
        prior=[NSData dataWithContentsOfURL:shelf];
        if (panel || !item || !prior || ![item.target validateMenuItem:item] ||
            ![NSApp sendAction:item.action to:item.target from:item]) return Failed;
        phase=Choose;
        return Waiting;
    }
    if (!panel) return Waiting;
    if (![prior isEqual:[NSData dataWithContentsOfURL:shelf]]) return Failed;
    NSView *body=panel.contentView;
    if (phase==Choose) {
        NSButton *choose=(id)importView(body,@"importFile",NO);
        NSButton *review=(id)importView(body,chrome?@"reviewChrome":@"reviewArc",NO);
        if (!review.enabled || !choose.enabled || choose.tag!=chrome ||
            [choose isKindOfClass:NSPopUpButton.class] ||
            importView(body,chrome?@"reviewArc":@"reviewChrome",NO)) return Failed;
        if (importSource==LocalProfile && chrome) {
            NSPopUpButton *picker=(id)importView(body,@"chromeProfile",NO);
            if (![picker.itemTitles isEqual:@[@"Default",@"Profile 2",@"Profile 10"]]) return Failed;
            [picker selectItemAtIndex:1];
            if (![picker sendAction:picker.action to:picker.target]) return Failed;
        } else if (!chrome) {
            NSButton *include=(id)importView(body,@"includeArcBookmarks",NO);
            if (!include.enabled || include.state!=NSControlStateValueOn) return Failed;
            if (importSource==LocalProfile && !cancelled) [include performClick:nil];
        }
        [(importSource==LocalProfile?review:choose) performClick:nil];
        phase=Review;
        return Waiting;
    }
    NSButton *confirm=(id)importView(body,@"importConfirm",NO);
    if (!confirm) return importView(body,@"No pages added",YES)?Failed:Waiting;
    BOOL combined=!chrome && importSource==LocalProfile && cancelled;
    NSString *folder=chrome?(importSource==LocalProfile?@"From Chrome · Profile 2":@"From Chrome"):@"From Arc";
    NSString *counts=importSource==ArcBackup?@"1 page  ·  2 new folders":combined?@"6 pages  ·  7 new folders":
        chrome?@"2 pages  ·  2 new folders":@"2 pages  ·  3 new folders";
    NSButton *cancel=(id)importView(body,@"importCancel",NO);
    if (!confirm.enabled || !cancel.enabled || !importView(body,folder,YES) || !importView(body,counts,YES) ||
        ((importView(body,@"Skipping 2 duplicate",YES)!=nil)!=(importSource!=ArcBackup))) return Failed;
    phase=Open;
    if (!cancelled) {
        [cancel performClick:nil];
        cancelled=YES;
        return !BrowsyOffscreenImport() && [prior isEqual:[NSData dataWithContentsOfURL:shelf]]?Waiting:Failed;
    }
    [confirm performClick:nil];
    cancelled=NO;
    if (!importView(panel.contentView,@"importDone",NO) || !importView(panel.contentView,folder,YES) ||
        [prior isEqual:[NSData dataWithContentsOfURL:shelf]]) return Failed;
    [panel close];
    prior=nil;
    return BrowsyOffscreenImport()?Failed:Imported;
}

static BrowsyRail *railFor(id<BrowsyWindow> win) {
    for (NSView *view in win.nativeHandle.contentView.subviews) {
        if ([view isKindOfClass:BrowsyRail.class] && !view.isHidden) return (BrowsyRail *)view;
    }
    return nil;
}

static NSButton *button(BrowsyRail *rail,NSString *name) {
    NSArray *rows=[[rail valueForKey:@"buttons"] arrayByAddingObjectsFromArray:[rail valueForKey:@"footer"]];
    for (NSButton *control in rows) {
        if ([control.title isEqualToString:name]) return control;
    }
    return nil;
}

// Give an independent sidebar a selected favorite without navigating a
// browser tab. The shared test library already has 1,200 visible links.
static BOOL resizeWithSelectedFavorite(void) {
    BrowsyRail *rail=[[BrowsyRail alloc] initWithFrame:NSMakeRect(0,0,217,600)];
    rail.windowID=@0;
    NSDictionary *tab=@{@"tab":@1,@"name":@"Test",@"url":@"https://claude.ai/new",@"active":@YES};
    NSDictionary *view=BrowsyRequest(@{@"op":@"view",@"window":rail.windowID,@"tabs":@[tab]});
    if (!view[@"revision"]) return NO;
    [rail update:view windows:@[]];
    NSScrollView *scroll=[rail valueForKey:@"scroll"];
    [scroll.documentView scrollPoint:NSMakePoint(0,34*600)];
    [rail layoutSubtreeIfNeeded];
    NSButton *pin=button(rail,@"Claude"), *anchor=button(rail,@"Page 600");
    CGFloat position=NSMinY(scroll.documentVisibleRect);
    CGFloat distance=NSMinY(anchor.frame)-position;
    BOOL kept=anchor && position>0 && pin.superview==rail && [[pin valueForKey:@"item"][@"active"] boolValue];
    [rail setFrameSize:NSMakeSize(149,345)];
    anchor=button(rail,@"Page 600");
    kept=kept && anchor && NSMinY(scroll.frame)==0 &&
        NSMinY(anchor.frame)-NSMinY(scroll.documentVisibleRect)==distance;
    [rail setFrameSize:NSMakeSize(217,600)];
    kept=kept && NSMinY(scroll.documentVisibleRect)==position && button(rail,@"Claude").superview==rail;

    // At the very top, keep the selected tile visible when it wraps onto
    // a second line below the bottom of a particularly short viewport.
    [scroll.documentView scrollPoint:NSZeroPoint];
    [rail setFrameSize:NSMakeSize(149,130)];
    pin=button(rail,@"Claude");
    BOOL revealed=pin.superview==scroll.documentView && NSContainsRect(scroll.documentVisibleRect,pin.frame);
    if (!kept || !revealed) [logText appendFormat:@"Selected favorite, anchor kept %d, tile revealed %d\n",kept,revealed];
    BrowsyRequest(@{@"op":@"forget",@"window":rail.windowID});
    return kept && revealed;
}

// Inspect the actual destinations without displaying a popup menu.
@interface BrowsyRail (FolderMenuChecks)
- (NSArray<NSDictionary *> *)folderDestinations;
- (BOOL)canMove:(NSDictionary *)source to:(NSNumber *)parent;
- (NSMenu *)destinationMenuForRow:(NSDictionary *)row;
@end

static BOOL validDestinationMenus(BrowsyRail *rail) {
    NSDictionary *fromArc=[button(rail,@"From Arc") valueForKey:@"item"];
    NSDictionary *workRow=[button(rail,@"Work") valueForKey:@"item"];
    if (!fromArc || !workRow || rail.view[@"folders"] || [rail valueForKey:@"folderCache"]) return NO;
    if ([rail destinationMenuForRow:@{@"id":@0,@"parent":@0,@"url":BrowsySettingsURL}] ||
        [rail valueForKey:@"folderCache"]) return NO;
    // The first drag over a folder loads the destinations. The menu and
    // subsequent drag updates share that list until the next revision.
    if ([rail canMove:fromArc to:workRow[@"id"]]) return NO;
    NSArray *folders=[rail valueForKey:@"folderCache"];
    NSDictionary *parents=[rail valueForKey:@"folderParents"];
    NSArray *names=[folders valueForKey:@"name"];
    if (![names isEqual:@[@"Code",@"From Arc",@"Work",@"Personal",@"Notes"]]) return NO;
    if (parents.count!=folders.count || [folders[4] count]!=4 ||
        [rail canMove:fromArc to:folders[4][@"id"]] || [rail canMove:workRow to:workRow[@"id"]] ||
        [rail canMove:@{@"folder":@YES,@"id":@999999} to:fromArc[@"id"]] ||
        [rail canMove:fromArc to:@999999] ||
        ![rail canMove:workRow to:folders[4][@"id"]] || [rail canMove:workRow to:@1] ||
        ![rail canMove:workRow to:@0]) return NO;
    // Personal is collapsed. Exclude Notes when moving Personal or From Arc,
    // but offer it at the original depth when moving Work.
    NSMenu *arc=[rail destinationMenuForRow:fromArc];
    NSMenu *work=[rail destinationMenuForRow:workRow];
    NSMenu *personal=[rail destinationMenuForRow:folders[3]];
    if (![[arc.itemArray valueForKey:@"title"] isEqual:@[@"Code"]] ||
        ![[work.itemArray valueForKey:@"title"] isEqual:@[@"Sidebar",@"Code",@"Personal",@"Notes"]] ||
        ![[work.itemArray valueForKey:@"indentationLevel"] isEqual:@[@0,@0,@1,@2]] ||
        ![[personal.itemArray valueForKey:@"title"] isEqual:@[@"Sidebar",@"Code",@"Work"]]) return NO;
    NSMenu *page=[rail destinationMenuForRow:[button(rail,@"Local test") valueForKey:@"item"]];
    NSMenu *favorite=[rail destinationMenuForRow:[button(rail,@"Gmail") valueForKey:@"item"]];
    NSMenu *live=[rail destinationMenuForRow:@{@"id":@0,@"parent":@0,@"url":url}];
    NSArray *all=[@[@"Sidebar"] arrayByAddingObjectsFromArray:names];
    return [[page.itemArray valueForKey:@"title"] isEqual:@[@"Sidebar",@"Code",@"From Arc",@"Personal",@"Notes"]] &&
        [[favorite.itemArray valueForKey:@"title"] isEqual:all] &&
        [[live.itemArray valueForKey:@"title"] isEqual:all] &&
        [rail folderDestinations]==folders && [rail valueForKey:@"folderParents"]==parents && !rail.view[@"folders"];
}

static BOOL reachable(NSView *host, NSView *control) {
    if (!control || !NSContainsRect(control.visibleRect,control.bounds)) return NO;
    NSPoint middle=NSMakePoint(NSMidX(control.bounds),NSMidY(control.bounds));
    return [host hitTest:[control convertPoint:middle toView:host.superview]]==control;
}

static BOOL restoredSelectionVisible(BrowsyRail *rail, NSDictionary *selected) {
    NSButton *active=button(rail,selected[@"name"]);
    NSScrollView *scroll=[rail valueForKey:@"scroll"];
    NSDictionary *row=[active valueForKey:@"item"];
    if ([row[@"tab"] isEqual:selected[@"tab"]] && [row[@"active"] boolValue] &&
        NSContainsRect(scroll.contentView.bounds,active.frame) && reachable(rail.window.contentView,active)) return YES;
    [logText appendFormat:@"Restored row %@, viewport %@, sidebar %@\n",
        NSStringFromRect(active.frame),NSStringFromRect(scroll.contentView.bounds),NSStringFromRect(rail.frame)];
    return NO;
}

// The events stay in the test application's own event queue. This also tests
// the close target, which an accessibility-only performClick would miss.
static void pressRow(NSButton *row, NSPoint down, NSPoint up, NSEventModifierFlags flags) {
    if (!row.window) return;
    NSEvent *(^event)(NSEventType)=^NSEvent *(NSEventType type) {
        NSPoint p=[row convertPoint:type==NSEventTypeLeftMouseDown ? down : up toView:nil];
        return [NSEvent mouseEventWithType:type location:p modifierFlags:flags
            timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:row.window.windowNumber
            context:nil eventNumber:0 clickCount:1 pressure:1];
    };
    [NSApp postEvent:event(NSEventTypeLeftMouseUp) atStart:YES];
    [row mouseDown:event(NSEventTypeLeftMouseDown)];
}

static void clickRowWithFlags(NSButton *row, BOOL close, NSEventModifierFlags flags) {
    NSPoint p=NSMakePoint(close ? NSWidth(row.bounds)-15 : NSMidX(row.bounds),NSMidY(row.bounds));
    pressRow(row,p,p,flags);
}

static void clickRow(NSButton *row, BOOL close) {
    clickRowWithFlags(row,close,0);
}

static void middleClick(NSButton *row) {
    // AppKit's mouseEventWithType: always supplies button 0 here. Construct
    // the center-button event in memory and call this test row directly.
    CGEventRef down=CGEventCreateMouseEvent(NULL,kCGEventOtherMouseDown,CGPointZero,kCGMouseButtonCenter);
    if (!down) return;
    NSEvent *event=[NSEvent eventWithCGEvent:down];
    if (event.buttonNumber==2) [row otherMouseDown:event];
    CFRelease(down);
}

static NSData *snapshot(NSView *view, NSInteger scale) {
    if (!view || NSIsEmptyRect(view.bounds)) return nil;
    NSBitmapImageRep *bitmap=[[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL
        pixelsWide:NSWidth(view.bounds)*scale pixelsHigh:NSHeight(view.bounds)*scale
        bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO
        colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
    bitmap.size=view.bounds.size;
    [view cacheDisplayInRect:view.bounds toBitmapImageRep:bitmap];
    return [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
}

// Check painted pixels, including the tint applied by AppKit. Labels, hover
// backgrounds and active indicators are neutral, and must not pass on their own.
static BOOL hasIconColor(NSButton *row,NSInteger scale,BOOL orange) {
    NSData *png=snapshot(row,scale);
    if (!png) return NO;
    NSBitmapImageRep *bitmap=[[NSBitmapImageRep alloc] initWithData:png];
    NSInteger count=0;
    for (NSInteger y=0;y<bitmap.pixelsHigh;y++) for (NSInteger x=0;x<bitmap.pixelsWide;x++) {
        NSColor *pixel=[[bitmap colorAtX:x y:y] colorUsingColorSpace:NSColorSpace.sRGBColorSpace];
        if (pixel.alphaComponent<0.5) continue;
        CGFloat r=pixel.redComponent,g=pixel.greenComponent,b=pixel.blueComponent;
        if (orange ? r>g+0.24 && g>b+0.04 : MAX(MAX(r,g),b)-MIN(MIN(r,g),b)>0.20) {
            if (++count>=12*scale*scale) return YES;
        }
    }
    return NO;
}

static BOOL checkTabColors(void) {
    BrowsyRail *rail=[[BrowsyRail alloc] initWithFrame:NSMakeRect(0,0,218,400)];
    NSButton *(^navigate)(NSString *)=^NSButton *(NSString *address) {
        NSDictionary *tab=@{@"name":@"Same title",@"url":address,@"tab":@1,@"active":@YES};
        [rail update:@{@"tabs":@[tab],@"favorites":@[],@"saved_count":@0,@"selection":@1,
                       @"selected_item":@0,@"selected_saved":NSNull.null,@"revision":@1} windows:@[]];
        return button(rail,@"Same title");
    };
    NSButton *row=navigate(@"https://www.alpha.invalid/one");
    if (!hasIconColor(row,1,NO)) return NO;
    NSData *original=snapshot(row,2);
    if (navigate(@"https://alpha.invalid/two")!=row || ![original isEqual:snapshot(row,2)]) return NO;
    id old=[row valueForKey:@"favicon"];
    if (navigate(@"https://bravo.invalid/")!=row || [original isEqual:snapshot(row,2)] ||
        !old || old==[row valueForKey:@"favicon"] || !hasIconColor(row,2,NO)) return NO;
    return navigate(@"chrome://settings/")==row && ![row valueForKey:@"favicon"];
}

static BOOL captureRail(BrowsyRail *rail, NSInteger scale) {
    NSString *output=NSProcessInfo.processInfo.environment[@"BROWSY_UI_IMAGES"];
    NSAppearance *old=rail.appearance;
    NSMutableArray<NSData *> *captures=[NSMutableArray array];
    for (NSString *style in @[NSAppearanceNameAqua,NSAppearanceNameDarkAqua,NSAppearanceNameAqua]) {
        rail.appearance=[NSAppearance appearanceNamed:style];
        [rail layoutSubtreeIfNeeded];
        NSData *image=snapshot(rail,scale);
        if (!image) break;
        for (NSString *name in @[@"Gmail",@"Calendar",@"Claude",@"ChatGPT",@"GitHub",
                                  @"localhost:3000",@"localhost:5173"]) {
            if (!hasIconColor(button(rail,name),scale,NO)) return NO;
        }
        [captures addObject:image];
        if (output.length && captures.count<=2) {
            NSString *name=scale==2 ? [style stringByAppendingString:@"@2x"] : style;
            NSString *file=[output stringByAppendingPathComponent:[name stringByAppendingPathExtension:@"png"]];
            [image writeToFile:file atomically:YES];
        }
    }
    rail.appearance=old;
    return captures.count==3 && ![captures[0] isEqual:captures[1]] && [captures[0] isEqual:captures[2]];
}

// Minimal local drag descriptor used by the AppKit destination callbacks.
@interface BrowsyTestDrag : NSObject
@property(nonatomic) NSButton *draggingSource;
@property(nonatomic) NSPoint draggingLocation;
@end
@implementation BrowsyTestDrag
@end

static BOOL dragAtEdge(BrowsyRail *rail, NSButton *source, BOOL down) {
    NSScrollView *scroll=[rail valueForKey:@"scroll"];
    NSRect visible=scroll.documentVisibleRect;
    NSPoint point=NSMakePoint(NSMidX(visible),down ? NSMaxY(visible)-5 : NSMinY(visible)+5);
    for (NSButton *target in [rail valueForKey:@"buttons"]) {
        if (target.superview!=scroll.documentView || !NSPointInRect(point,target.frame)) continue;
        BrowsyTestDrag *drag=[BrowsyTestDrag new];
        drag.draggingSource=source;
        drag.draggingLocation=[scroll.documentView convertPoint:point toView:nil];
        [target draggingEntered:(id)drag];
        if (![target wantsPeriodicDraggingUpdates] || [target draggingUpdated:(id)drag]!=NSDragOperationMove) return NO;
        if (down) {
            // A stationary pointer is now over a different page. Finish the
            // drop on the original receiver, then check what was saved.
            NSPoint after=[scroll.documentView convertPoint:drag.draggingLocation fromView:nil];
            NSButton *current=[target valueForKey:@"dropTarget"];
            if (!current || target==current || !NSPointInRect(after,current.frame) ||
                ![current.title hasPrefix:@"Page "] || ![[current valueForKey:@"dropMark"] integerValue]) return NO;
            BOOL below=after.y>NSMidY(current.frame);
            if (![target performDragOperation:(id)drag]) return NO;
            NSString *path=[result.stringByDeletingLastPathComponent stringByAppendingPathComponent:@"Sidebar.json"];
            NSData *data=[NSData dataWithContentsOfFile:path];
            NSDictionary *shelf=data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
            NSArray *names=[shelf[@"entries"] valueForKey:@"name"];
            NSUInteger moved=[names indexOfObject:source.title],neighbor=[names indexOfObject:current.title];
            if (moved==NSNotFound || neighbor==NSNotFound || (below ? moved!=neighbor+1 : moved+1!=neighbor)) return NO;
        }
        [target draggingExited:(id)drag];
        CGFloat delta=NSMinY(scroll.documentVisibleRect)-NSMinY(visible);
        return down ? delta>0 : delta<0;
    }
    return NO;
}

static BOOL drop(NSButton *from, NSButton *to, CGFloat fraction) {
    if (!from || !to) return NO;
    BrowsyTestDrag *drag=[BrowsyTestDrag new];
    drag.draggingSource=from;
    NSPoint p=NSMakePoint(NSWidth(to.bounds)*fraction,NSHeight(to.bounds)*fraction);
    drag.draggingLocation=[to convertPoint:p toView:nil];
    id<NSDraggingInfo> info=(id)drag;
    if ([to draggingEntered:info]!=NSDragOperationMove) return NO;
    BOOL success=[to performDragOperation:info];
    [to draggingEnded:info];
    return success;
}

// Exercise the actual row's drag recognition, drag item, source policy and
// destination. The disposable app supplies just the system's drag transport,
// so this test can run with no physical pointer on the Mac desktop.
static __weak NSButton *destination;
static CGFloat location;
static BOOL delivered;

static NSDraggingSession *transport(NSButton *row,SEL command,NSArray<NSDraggingItem *> *items,
                                    NSEvent *event,id<NSDraggingSource> source) {
    if ((id)source!=row || items.count!=1 || !items.firstObject.imageComponents.count ||
        event.type!=NSEventTypeLeftMouseDown || !destination) return nil;
    NSPasteboardItem *marker=(NSPasteboardItem *)items.firstObject.item;
    if (![marker isKindOfClass:NSPasteboardItem.class] || marker.types.count!=1 ||
        ![[marker stringForType:@"com.browsy.desktop.sidebar-row"] isEqual:@"row"]) return nil;
    id session=[BrowsyTestDrag new];
    if ([source draggingSession:session sourceOperationMaskForDraggingContext:NSDraggingContextOutsideApplication]!=NSDragOperationNone ||
        [source draggingSession:session sourceOperationMaskForDraggingContext:NSDraggingContextWithinApplication]!=NSDragOperationMove) return nil;
    if ([[row valueForKey:@"kind"] isEqual:@"favorite"]) {
        // Wrap the tiles after pickup, then drop on the moved target.
        BrowsyRail *rail=[row valueForKey:@"rail"];
        NSSize size=rail.frame.size;
        [rail setFrameSize:NSMakeSize(111,size.height)];
        delivered=NSMinY(destination.frame)>NSMinY(row.frame) &&
            reachable(rail.window.contentView,destination) && drop(row,destination,location);
        [rail setFrameSize:size];
    } else delivered=drop(row,destination,location);
    return nil;
}

static BOOL dragRow(NSButton *from,NSButton *to,CGFloat fraction) {
    if (!from.window || !to || from.window!=to.window) return NO;
    static Class testClass;
    Class original=object_getClass(from);
    if (!testClass) {
        SEL method=@selector(beginDraggingSessionWithItems:event:source:);
        testClass=objc_allocateClassPair(original,"BrowsyDragTestRow",0);
        if (!testClass || !class_addMethod(testClass,method,(IMP)transport,
                method_getTypeEncoding(class_getInstanceMethod(original,method)))) return NO;
        objc_registerClassPair(testClass);
    }
    destination=to; location=fraction; delivered=NO;
    object_setClass(from,testClass);
    NSPoint start=[from convertPoint:NSMakePoint(NSMidX(from.bounds),NSMidY(from.bounds)) toView:nil];
    NSEvent *(^event)(NSEventType,CGFloat)=^NSEvent *(NSEventType type,CGFloat dx){
        return [NSEvent mouseEventWithType:type location:NSMakePoint(start.x+dx,start.y) modifierFlags:0
            timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:from.window.windowNumber
            context:nil eventNumber:0 clickCount:1 pressure:1];
    };
    // Post in reverse order to the *test process* only. The first movement
    // stays below the threshold. The second must initiate the session.
    [NSApp postEvent:event(NSEventTypeLeftMouseDragged,8) atStart:YES];
    [NSApp postEvent:event(NSEventTypeLeftMouseDragged,1) atStart:YES];
    [from mouseDown:event(NSEventTypeLeftMouseDown,0)];
    object_setClass(from,original);
    destination=nil;
    return delivered;
}

static NSButton *firstTab(BrowsyRail *rail) {
    for (NSButton *row in [rail valueForKey:@"buttons"])
        if ([[row valueForKey:@"kind"] isEqual:@"tab"]) return row;
    return nil;
}

static BOOL cancelsCrossingPress(id<BrowsyWindow> win, BrowsyRail *rail) {
    NSButton *inactive=firstTab(rail);
    if (!reachable(win.nativeHandle.contentView,inactive) || [[inactive valueForKey:@"item"][@"active"] boolValue])
        return NO;
    // Cross the close target in either direction below the drag threshold.
    NSPoint body=NSMakePoint(NSWidth(inactive.bounds)-33,NSMidY(inactive.bounds));
    NSPoint close=NSMakePoint(body.x+4,body.y);
    NSString *selected=win.activeTab.uniqueID;
    pressRow(inactive,close,body,0);
    pressRow(inactive,body,close,0);
    return win.tabs.count==3 && [win.activeTab.uniqueID isEqual:selected];
}

static void finish(NSString *message) {
    [logText appendString:message];
    [logText writeToFile:result atomically:YES encoding:NSUTF8StringEncoding error:NULL];
}
static void advance(NSString *name) {
    [logText appendFormat:@"✓ %@\n",name];
    step++;
    tries=0;
}

static BOOL keptProjectCopies(id<BrowsyWindow> win) {
    NSString *address=[url stringByAppendingString:@"first-project"];
    return win.tabs.count==3 && BrowsyFindWindow(second).tabs.count==7 &&
        [BrowsyFindTab(win,projectTab).URL isEqual:address] && [BrowsyFindTab(win,projectCopy).URL isEqual:address] &&
        [BrowsyRequest(@{@"op":@"bound_tab",@"window":first,@"id":projectID})[@"tab"] isEqual:projectTab] &&
        [BrowsyRequest(@{@"op":@"bound_tab",@"window":first,@"id":homeID})[@"tab"]
            isEqual:@(win.activeTab.uniqueID.longLongValue)];
}

// Send the key equivalent directly to this temporary app's main menu.
// No keystrokes leave the test process. Some commands need a key window.
static BOOL shortcut(NSWindow *window,NSString *key,unsigned short code) {
    NSEventModifierFlags flags=NSEventModifierFlagCommand;
    if (![key isEqual:key.lowercaseString]) flags|=NSEventModifierFlagShift;
    NSEvent *event=[NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint
        modifierFlags:flags timestamp:NSProcessInfo.processInfo.systemUptime
        windowNumber:window.windowNumber context:nil characters:key charactersIgnoringModifiers:key
        isARepeat:NO keyCode:code];
    return [NSApp.mainMenu performKeyEquivalent:event];
}

// Exercise the toolbar separately from the menu shortcut. Stay inside this test
// window's native groups and never search a webpage for a matching label.
static BOOL pressTabToggle(id parent, NSString *title) {
    for (id child in [parent accessibilityChildren]) {
        if ([child isKindOfClass:BrowsyRail.class]) continue;
        NSString *role=[child accessibilityRole];
        if ([role isEqual:NSAccessibilityToolbarRole]) {
            for (id control in [child accessibilityChildren]) {
                if ([[control accessibilityRole] isEqual:NSAccessibilityButtonRole] &&
                    [[control accessibilityTitle] isEqual:title]) {
                    return [control accessibilityPerformPress];
                }
            }
        }
        if ([role isEqual:NSAccessibilityGroupRole] && pressTabToggle(child,title)) return YES;
    }
    return NO;
}

static CGFloat contentLeft(NSView *host) {
    CGFloat left=NSWidth(host.bounds);
    for (NSView *view in host.subviews) {
        if (!view.hidden && !NSIsEmptyRect(view.bounds) &&
            [view isKindOfClass:NSClassFromString(@"WebContentsViewCocoa")]) {
            left=MIN(left,NSMinX(view.frame));
        }
    }
    return left;
}

// Query the engine's own divider, skipping the toolbar separator and page.
static NSRect sidebarDivider(id node) {
    if ([node isKindOfClass:BrowsyRail.class] || [[node accessibilityRole] isEqual:@"AXWebArea"])
        return NSZeroRect;
    if ([[node accessibilityRole] isEqual:@"AXSplitter"] && NSHeight([node accessibilityFrame])>80)
        return [node accessibilityFrame];
    for (id child in [node accessibilityChildren]) {
        NSRect found=sidebarDivider(child);
        if (!NSIsEmptyRect(found)) return found;
    }
    return NSZeroRect;
}

// Chromium checks the current button state during mouseDown: before
// capturing a drag. Supply it only for that call in this test process.
static NSUInteger heldLeftButton(id sender, SEL action) {return 1;}

static void dividerEvent(NSView *host, CGFloat x, BOOL begin, BOOL end, NSInteger clicks) {
    NSEvent *(^event)(NSEventType)=^NSEvent *(NSEventType type) {
        NSPoint p=[host convertPoint:NSMakePoint(x,266) toView:nil];
        return [NSEvent mouseEventWithType:type location:p modifierFlags:0
            timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:host.window.windowNumber
            context:nil eventNumber:0 clickCount:MAX(1,clicks) pressure:1];
    };
    if (begin) {
        Method buttons=class_getClassMethod(NSEvent.class,@selector(pressedMouseButtons));
        IMP original=method_setImplementation(buttons,(IMP)heldLeftButton);
        @try { [host mouseDown:event(NSEventTypeLeftMouseDown)]; }
        @finally { method_setImplementation(buttons,original); }
    }
    if (!clicks) [host mouseDragged:event(NSEventTypeLeftMouseDragged)];
    if (end) [host mouseUp:event(NSEventTypeLeftMouseUp)];
}

static void resizeComplete(CGFloat left) {
    NSString *file=[result stringByAppendingFormat:@".size%d",resizeStep++];
    [@(left).stringValue writeToFile:file atomically:YES encoding:NSUTF8StringEncoding error:nil];
    tries=0;
}

// Each pair of geometry notifications belongs to the same resize step. Leave
// the actual page steady so tab changes cannot mask a full scan per frame.
static void checkResizeWork(NSView *page, int turn, dispatch_block_t done) {
    extern NSUInteger BrowsyFrameChecks, BrowsyTabReads;
    static NSUInteger frames, reads;
    if (!turn) {
        frames=BrowsyFrameChecks;
        reads=BrowsyTabReads;
    }
    if (turn==60) {
        NSUInteger fits=BrowsyFrameChecks-frames, tabs=BrowsyTabReads-reads;
        [logText appendFormat:@"60 resize steps in two windows, %lu frame checks, %lu tab reads\n",fits,tabs];
        // Allow independent tab notifications and the fallback timer.
        if (fits<60 || fits>=90 || tabs>=60) {
            finish(@"Window resize missed a frame or repeatedly scanned live tabs");return;
        }
        done();
        return;
    }
    NSNotificationCenter *events=NSNotificationCenter.defaultCenter;
    [events postNotificationName:NSWindowDidResizeNotification object:page.window];
    [events postNotificationName:NSViewFrameDidChangeNotification object:page];
    dispatch_async(dispatch_get_main_queue(),^{checkResizeWork(page,turn+1,done);});
}

static void runStep(void) {
    if (++tries>90) {
        finish([NSString stringWithFormat:@"Timed out at native step %d",step]);
        return;
    }
    NSArray<id<BrowsyWindow>> *wins=NSApp.appleScriptWindows;
    id<BrowsyWindow> win=first ? BrowsyFindWindow(first) : wins.firstObject;
    BrowsyRail *rail=railFor(win);
    switch (step) {
        case 0: {
            NSButton *code=button(rail,@"Code");
            if (!code || !button(rail,@"GitHub")) break;
            first=rail.windowID;
            NSPoint center=NSMakePoint(NSMidX(code.bounds),NSMidY(code.bounds));
            NSView *container=win.nativeHandle.contentView;
            if ([container hitTest:[code convertPoint:center toView:container.superview]]!=code) {
                finish(@"The native sidebar did not receive a hit."); return;
            }
            NSRect divider=sidebarDivider(container);
            if (NSIsEmptyRect(divider)) break;
            CGFloat left=contentLeft(container);
            for (CGFloat x=left-NSWidth(divider)+0.5; x<left; x++) {
                NSPoint point=NSMakePoint(x,NSMidY(rail.frame));
                if ([container hitTest:[container convertPoint:point toView:container.superview]]!=container) {
                    finish(@"The sidebar intercepted part of Chromium's resize handle"); return;
                }
            }
            [logText appendString:@"✓ Leave the full sidebar divider available for resizing\n"];
            if (![NSApp.mainMenu.itemArray.firstObject.title isEqual:@"Browsy"]) {
                finish(@"Unexpected app menu name"); return;
            }
            NSMenuItem *passkeys=[NSApp.helpMenu itemWithTitle:@"Passkeys…"];
            if (!passkeys.target || ![passkeys.target respondsToSelector:passkeys.action] ||
                ![passkeys.target respondsToSelector:@selector(validateMenuItem:)] ||
                [(id<NSMenuItemValidation>)passkeys.target validateMenuItem:passkeys]) {
                finish(@"Passkey help must exist and stay disabled in background sessions");return;
            }
            NSString *passkeyError=BrowsyCheckPasskeys();
            if (passkeyError) { finish(passkeyError);return; }
            [logText appendString:@"✓ Explain passkey availability and nearby-device sign-in without asking for access\n"];
            NSString *mediaError=BrowsyCheckMediaPanel(NSApp.mainMenu.itemArray.firstObject.submenu,
                ^NSData *(NSView *panel) { return snapshot(panel,2); });
            if (mediaError) { finish(mediaError);return; }
            [logText appendString:@"✓ Check offscreen media controls, denied requests and missing inputs without touching devices\n"];
            if (!checkTabColors() || !captureRail(rail,1) || !captureRail(rail,2)) {
                finish(@"Missing or stale site colors after navigation or an appearance change");return;
            }
            [logText appendString:@"✓ Check site colors after navigation and light/dark switches at 1× and 2×\n"];
            NSSize size=rail.frame.size;
            [rail setFrameSize:NSMakeSize(111,size.height)];
            NSData *port3000=snapshot(button(rail,@"localhost:3000"),1);
            NSData *port5173=snapshot(button(rail,@"localhost:5173"),1);
            [rail setFrameSize:size];
            if (!port3000 || !port5173 || [port3000 isEqual:port5173]) {
                finish(@"The localhost shortcuts look identical at minimum width");return;
            }
            [logText appendString:@"✓ Distinguish local development ports at minimum width\n"];
            // An invalid edit used to open a blocking alert and trip the
            // background helper's activation guard. A prompt must cancel too.
            BrowsyEdit(@{@"op":@"add",@"parent":@0,@"name":@" Code "});
            if (BrowsyPrompt(@"New folder",@"Folder name",nil,@"Create") || NSApp.isActive) {
                finish(@"A background sidebar operation requested desktop input");return;
            }
            [logText appendString:@"✓ Report a duplicate folder and cancel text prompts without a dialog\n"];
            if (rail.view[@"folders"] || [rail valueForKey:@"folderCache"]) {
                finish(@"Folder destinations loaded before the first menu or drag");return;
            }
            if ([rail destinationMenuForRow:[code valueForKey:@"item"]] ||
                [[rail valueForKey:@"folderCache"] count]!=1 || [rail valueForKey:@"folderParents"]) {
                finish(@"The only root folder had an invalid move destination");return;
            }
            originalCode=code;
            [code performClick:nil];
            advance(@"Native sidebar hit testing and application menu");
            break;
        }
        case 1: {
            if (!rail || button(rail,@"GitHub")) break;
            if ([rail valueForKey:@"folderCache"]) {
                finish(@"A folder toggle kept stale destinations");return;
            }
            ImportState state=importAfterCancel(NO);
            if (state==Waiting) break;
            if (state==Failed) {finish(@"Arc file review failed");return;}
            advance(@"Import a real Markdown file from the File menu after first canceling its preview");
            break;
        }
        case 2:
            if (!button(rail,@"From Arc")) break;
            [button(rail,@"From Arc") performClick:nil];
            advance(@"Keep imported pages asleep");
            break;
        case 3:
            if (!button(rail,@"Work")) break;
            [button(rail,@"Work") performClick:nil];
            advance(@"Expand a nested folder");
            break;
        case 4: {
            if (!button(rail,@"Local test")) break;
            if (!validDestinationMenus(rail)) {
                finish(@"Folder destinations lost their order, depth or exclusions");return;
            }
            [logText appendString:@"✓ Check move and save menus with collapsed descendants and favorites\n"];
            if (win.tabs.count!=1) {finish(@"Saved links opened without a click");return;}
            NSString *selected=win.activeTab.uniqueID;
            clickRowWithFlags(button(rail,@"Local test"),NO,NSEventModifierFlagCommand);
            if (win.tabs.count!=2 || ![win.activeTab.uniqueID isEqual:selected]) {
                finish(@"Command-click on a saved page did not keep the original tab active");return;
            }
            // Select it again before the next scheduled sidebar refresh.
            clickRow(button(rail,@"Local test"),NO);
            if (win.tabs.count!=2 || [win.activeTab.uniqueID isEqual:selected]) {
                finish(@"A quick second click on a saved link duplicated or missed the new tab");return;
            }
            advance(@"Command-click a saved page in the background and immediately select it without duplication");
            break;
        }
        case 5: {
            if (win.tabs.count!=2 || ![win.activeTab.title isEqual:@"Local QA"]) break;
            savedTab=@(win.activeTab.uniqueID.longLongValue);
            if (![[[button(rail,@"Local test") valueForKey:@"item"] objectForKey:@"tab"] isEqual:savedTab] ||
                ![[[button(rail,@"Local test") valueForKey:@"item"] objectForKey:@"active"] boolValue]) break;
            NSButton *saved=button(rail,@"Local test");
            clickRowWithFlags(saved,NO,NSEventModifierFlagCommand);
            if (win.tabs.count!=3 || win.activeTab.uniqueID.longLongValue!=savedTab.longLongValue ||
                ![[saved valueForKey:@"item"][@"tab"] isEqual:savedTab]) {
                finish(@"Opening a copy took over the saved page");return;
            }
            // Drop the live copy after the last sibling. Preserve the saved
            // title and ID, and bind it to the copy that was actually dragged.
            NSNumber *copyID=@(win.tabs.lastObject.uniqueID.longLongValue);
            NSDictionary *original=[saved valueForKey:@"item"];
            BrowsyEdit(@{@"op":@"add",@"parent":original[@"parent"],@"name":@"End marker",
                     @"url":[url stringByAppendingString:@"end-marker"]});
            BrowsySelectTab(win,win.activeTab);
            NSButton *copy=nil, *marker=button(rail,@"End marker");
            for (NSButton *row in [rail valueForKey:@"buttons"])
                if ([[row valueForKey:@"item"][@"tab"] isEqual:copyID]) copy=row;
            if (!copy || !marker || NSMinY(saved.frame)>=NSMinY(marker.frame) || !dragRow(copy,marker,0.9)) {
                finish(@"Could not drop a second copy at the end of a folder");return;
            }
            BrowsySelectTab(win,win.activeTab);
            saved=button(rail,@"Local test");
            NSDictionary *moved=[saved valueForKey:@"item"];
            if (![moved[@"id"] isEqual:original[@"id"]] || ![moved[@"tab"] isEqual:copyID] ||
                NSMinY(saved.frame)<=NSMinY(marker.frame)) {
                finish(@"Dropping a second copy at the end ignored the drop position or lost its binding");return;
            }
            BrowsyEdit(@{@"op":@"remove",@"id":[marker valueForKey:@"item"][@"id"]});
            BrowsyClose(first,copyID);
            [logText appendString:@"✓ Move a saved page to the last slot by dragging another open copy\n"];
            [button(rail,@"New Tab") performClick:nil];
            advance(@"Render a local site, open and close an independent background copy, then click New Tab");
            break;
        }
        case 6: {
            if (win.tabs.count!=3) break;
            NSButton *saved=button(rail,@"Local test");
            if (!saved || [[saved valueForKey:@"item"][@"active"] boolValue]) break;
            // Simulate an ordinary window update just before the click. A
            // pending background refresh must not delay the user's selection.
            [NSNotificationCenter.defaultCenter postNotificationName:NSWindowDidUpdateNotification
                                                                 object:win.nativeHandle];
            [saved sendAction:saved.action to:saved.target];
            if (win.activeTab.uniqueID.longLongValue!=savedTab.longLongValue ||
                ![[button(rail,@"Local test") valueForKey:@"item"][@"active"] boolValue]) {
                finish(@"The saved row and Chromium selection diverged during the click");return;
            }
            dispatch_async(dispatch_get_main_queue(),^{
                selectedOnNextTurn=[[button(rail,@"Local test") valueForKey:@"item"][@"active"] boolValue];
            });
            advance(@"Switch back to the live page");
            break;
        }
        case 7: {
            if (!menuSelection) {
                if (win.activeTab.uniqueID.longLongValue!=savedTab.longLongValue) break;
                if (!selectedOnNextTurn) {finish(@"A pending window update delayed the sidebar selection");return;}
                [logText appendString:@"✓ Prioritize the clicked tab over a queued background refresh\n"];
                // The inactive helper has no macOS key window. Route the real
                // Control-Tab menu command directly to this Chromium window.
                NSMenuItem *next=nil;
                for (NSMenuItem *group in NSApp.mainMenu.itemArray) {
                    for (NSMenuItem *item in group.submenu.itemArray) {
                        if ([item.keyEquivalent isEqual:@"\t"] && item.keyEquivalentModifierMask==NSEventModifierFlagControl)
                            next=item;
                    }
                }
                if (!next || ![NSApp sendAction:next.action to:win.nativeHandle from:next]) {
                    finish(@"Missing Select Next Tab command");return;
                }
                menuSelection=@(win.activeTab.uniqueID.longLongValue);
                if ([menuSelection isEqual:savedTab]) {finish(@"Chromium did not change tabs");return;}
                dispatch_async(dispatch_get_main_queue(),^{
                    menuUpdated=[menuSelection isEqual:[rail valueForKey:@"view"][@"selection"]];
                });
                break;
            }
            if (!menuUpdated) {finish(@"The sidebar missed a Chromium tab switch");return;}
            [logText appendString:@"✓ Follow Chromium's Select Next Tab command without a sidebar click\n"];
            NSButton *saved=button(rail,@"Local test");
            [saved sendAction:saved.action to:saved.target];
            if (win.tabs.count!=3) {finish(@"Reopened a duplicate tab");return;}
            clickRow(button(rail,@"Local test"),YES);
            win.givenName=@"Build";
            BrowsyRefresh();
            advance(@"Click the close control and retain the saved shortcut");
            break;
        }
        case 8: {
            if (win.tabs.count!=2 || !button(rail,@"Build") || !button(rail,@"Local test")) break;
            if ([[[button(rail,@"Local test") valueForKey:@"item"] objectForKey:@"tab"] longLongValue]) break;
            NSString *selected=win.activeTab.uniqueID;
            middleClick(button(rail,@"Local test"));
            if (win.tabs.count!=3 || ![win.activeTab.uniqueID isEqual:selected]) {
                finish(@"Middle click did not open the saved page in the background");return;
            }
            middleClick(button(rail,@"Local test"));
            if (win.tabs.count!=2 || ![win.activeTab.uniqueID isEqual:selected]) {
                finish(@"Middle click did not close the saved page");return;
            }
            if ([[button(rail,@"Local test") valueForKey:@"item"][@"tab"] longLongValue]) {
                finish(@"Two quick middle clicks left a stale open indicator");return;
            }
            // Open the shortcut and leave its origin before the first paint.
            // The original shortcut looks identical before and after the
            // navigation, but its old tab now belongs to an unrelated page.
            clickRow(button(rail,@"Local test"),NO);
            NSNumber *redirected=@(win.activeTab.uniqueID.longLongValue);
            win.activeTab.URL=BrowsySettingsURL;
            if (win.tabs.count!=3 || ![win.activeTab.URL isEqual:BrowsySettingsURL]) {
                finish(@"The newly opened shortcut did not navigate away");return;
            }
            middleClick(button(rail,@"Local test"));
            if (win.tabs.count!=4 || ![BrowsyFindTab(win,redirected).URL isEqual:BrowsySettingsURL] ||
                win.activeTab.uniqueID.longLongValue!=redirected.longLongValue) {
                finish(@"Middle click closed a page that left the shortcut before its first refresh");return;
            }
            middleClick(button(rail,@"Local test"));
            if (win.tabs.count!=3 || ![BrowsyFindTab(win,redirected).URL isEqual:BrowsySettingsURL]) {
                finish(@"A second middle click did not close only the replacement shortcut");return;
            }
            BrowsyClose(first,redirected);
            [logText appendString:@"✓ Preserve a newly opened tab that navigates away before the first refresh\n"];
            // The engine can already have the right tab while the row still
            // looks closed. Click before any scheduled refresh can run.
            id<BrowsyTab> direct=BrowsyOpen(first,url);
            NSString *opened=direct.uniqueID;
            if (![win.activeTab.URL isEqual:url]) {finish(@"The direct navigation did not start");return;}
            clickRow(button(rail,@"Local test"),NO);
            if (win.tabs.count!=3 || ![win.activeTab.uniqueID isEqual:opened]) {
                finish(@"An immediate click duplicated a page opened outside the sidebar");return;
            }
            NSButton *link=button(rail,@"Local test");
            if ([[link valueForKey:@"item"][@"tab"] longLongValue]!=opened.longLongValue) {
                finish(@"A quick selection left the saved page marked closed");return;
            }
            win.activeTab.URL=BrowsySettingsURL;
            clickRow(link,YES);
            if (win.tabs.count!=3 || ![win.activeTab.uniqueID isEqual:opened] ||
                ![win.activeTab.URL isEqual:BrowsySettingsURL] || [[link valueForKey:@"item"][@"tab"] longLongValue]) {
                finish(@"A stale close control still targeted a tab that navigated away");return;
            }
            BrowsyClose(first,@(opened.longLongValue));
            [logText appendString:@"✓ Reuse a newly opened page and protect it from a stale close control after navigation\n"];
            BrowsyNewWindow();
            advance(@"Middle-click to open and close, rename a window and create another");
            break;
        }
        case 9: {
            if (wins.count!=2) break;
            id<BrowsyWindow> other=wins.firstObject.uniqueID.longLongValue==first.longLongValue?wins.lastObject:wins.firstObject;
            BrowsyRail *next=railFor(other);
            if (!next || !button(next,@"Local test")) break;
            second=next.windowID;
            if ([second isEqual:first] || other.tabs.count!=1) {finish(@"Windows shared live tabs");return;}
            BrowsyShowWindow(first);
            advance(@"Independent windows with shared folders");
            break;
        }
        case 10: {
            // Inactive apps (including on a locked screen) do not always have
            // a main window. Verify the relative order within our own app.
            NSWindow *other=BrowsyFindWindow(second).nativeHandle;
            if (NSApp.active) {
                if (NSApp.mainWindow!=win.nativeHandle) break;
            } else {
                NSArray *order=NSApp.orderedWindows;
                NSUInteger a=[order indexOfObject:win.nativeHandle], b=[order indexOfObject:other];
                if (a>=b && (a!=NSNotFound || b!=NSNotFound)) break;
                if (a==NSNotFound) [logText appendString:@"• No visible desktop to check the relative window order\n"];
            }
            BrowsyRail *inactive=railFor(BrowsyFindWindow(second));
            if (!BrowsyHasSnapshot(inactive) || !BrowsyHasSnapshot(rail)) break;
            NSUInteger before=win.tabs.count;
            clickRow(button(rail,@"Local test"),NO);
            if (win.tabs.count!=before+1 || ![win.activeTab.URL isEqual:url] ||
                !BrowsyHasSnapshot(inactive) || BrowsyHasSnapshot(rail)) {
                finish(@"Opening a saved page should invalidate only its own window");return;
            }
            BrowsyClose(first,@(win.activeTab.uniqueID.longLongValue));
            [logText appendString:@"✓ Keep inactive tabs cached when opening a shortcut in another window\n"];
            // Chromium owns the virtual screen. The test driver resizes the
            // window hosting the import page through Browser.setWindowBounds.
            NSMenuItem *entry=[NSApp.mainMenu.itemArray.firstObject.submenu itemWithTag:40014];
            if (![entry.title isEqual:@"Import Browser Data…"] ||
                ![NSApp sendAction:entry.action to:entry.target from:entry]) {
                finish(@"The application menu did not open Browsy’s import guide");return;
            }
            advance(@"Open the import guide in the selected window from the application menu");
            break;
        }
        case 11: {
            if (wins.count!=2 || ![win.activeTab.title isEqual:@"Import into Browsy"]) break;
            NSSize size=win.nativeHandle.frame.size;
            CGFloat pageTop=0;
            NSView *page=nil;
            for (NSView *view in win.nativeHandle.contentView.subviews) {
                if (!view.hidden && [view isKindOfClass:NSClassFromString(@"WebContentsViewCocoa")]) {
                    page=view;
                    pageTop=MAX(pageTop,NSMaxY(view.frame));
                }
            }
            if (tries==90) [logText appendFormat:@"Window %@, page top %.0f, sidebar %@\n",
                NSStringFromSize(size),pageTop,NSStringFromRect(rail.frame)];
            NSView *host=win.nativeHandle.contentView;
            CGFloat left=contentLeft(host);
            if (!resizeStep) {
                // The renderer can finish before the sidebar receives its
                // title. Establish a visible selection at the original size
                // before asking the driver to shorten the window.
                static NSNumber *selection;
                NSButton *active=button(rail,@"Import into Browsy");
                NSDictionary *item=[active valueForKey:@"item"];
                if (!selection) {
                    if (!active || ![item[@"active"] boolValue] ||
                        [item[@"tab"] longLongValue]!=win.activeTab.uniqueID.longLongValue) break;
                    if (size.width!=1440 || size.height!=900 || !reachable(host,active)) {
                        finish(@"Import tab was not reachable before resizing");return;
                    }
                    selection=item[@"tab"];
                    [@"ready" writeToFile:[result stringByAppendingString:@".beforeResize"]
                               atomically:YES encoding:NSUTF8StringEncoding error:nil];
                    tries=0;
                    break;
                }
                if (size.width!=640 || size.height!=460 || pageTop<340 || pageTop>460 ||
                    NSMaxY(rail.frame)!=pageTop) break;
                if (![selection isEqual:item[@"tab"]] || ![item[@"active"] boolValue]) {
                    finish(@"Shortening the window changed the selected tab");return;
                }
                if (!reachable(host,active)) {
                    finish(@"Shortening the window hid the selected tab behind the footer");return;
                }
                static BOOL checking;
                if (!checking) {
                    checking=YES;
                    [logText appendString:@"✓ Keep the selected tab visible and clickable in a 640 × 460 window\n"];
                    checkResizeWork(page,0,^{resizeComplete(left);});
                }
                break;
            }
            static BOOL sent;
            if (resizeStep==4) {
                if (size.width!=600 || size.height!=680) break;
                if (!sent) {
                    NSButton *collapse=button(rail,@"Collapse Sidebar");
                    if (!reachable(host,collapse)) {
                        if (tries==35) {finish(@"A wide panel left the page squeezed without a collapse control");return;}
                        break;
                    }
                    [collapse performClick:nil];
                    sent=YES;
                    break;
                }
                if (rail || left>=115) break;
                sent=NO;
                resizeComplete(left);
                break;
            }
            if (size.width!=920 || size.height!=680 || pageTop<500 || pageTop>680) break;
            // The headless pointer stays still. Move the virtual window
            // underneath it to change the relative drag position.
            static CGFloat start,previous,grip;
            CGFloat origin=NSMinX(win.nativeHandle.frame);
            if (!sent) {
                if (resizeStep>1 && previous==origin) break;
                if (resizeStep==5) {
                    if (!pressTabToggle(host,@"Expand Tabs")) {finish(@"Could not restore the wide panel");return;}
                } else if (resizeStep==6) {
                    for (NSInteger clicks=1;clicks<=2;clicks++)
                        dividerEvent(host,left-2,YES,YES,clicks);
                } else {
                    if (resizeStep==1) {start=origin;grip=left-2;}
                    dividerEvent(host,grip+start-origin,resizeStep==1,resizeStep==3,0);
                }
                previous=origin;
                sent=YES;
                break;
            }
            // The window can move before Chromium reports its new page edge.
            if ((resizeStep==2 && left!=115) || ((resizeStep==3 || resizeStep==5) && left!=497) ||
                (resizeStep==6 && left!=221)) break;
            if (!rail || NSMaxX(rail.frame)!=left-4 || NSMaxY(rail.frame)!=pageTop) {
                if (tries<85) break;
                finish(@"Dragging the divider separated the sidebar from the page");return;
            }
            if (button(rail,@"Collapse Sidebar")) {finish(@"A roomy window kept its recovery control");return;}
            id<BrowsyWindow> other=BrowsyFindWindow(second);
            if (contentLeft(other.nativeHandle.contentView)!=245 || NSMaxX(railFor(other).frame)!=241) {
                finish(@"Dragging the divider also resized the other window’s page");return;
            }
            for (NSString *name in @[@"Gmail",@"Build",@"New folder",@"Code",@"Import into Browsy"]) {
                if (!reachable(host,button(rail,name))) {
                    finish([NSString stringWithFormat:@"%@ was unreachable at width %.0f",name,left]);return;
                }
            }
            NSButton *row=button(rail,@"Import into Browsy");
            static NSTrackingArea *area;
            for (NSTrackingArea *entry in row.trackingAreas) {
                if (entry.owner==row && (entry.options & NSTrackingInVisibleRect) &&
                    (entry.options & NSTrackingMouseMoved) && !area) area=entry;
            }
            if (!area || ![row.trackingAreas containsObject:area]) {
                finish(@"Resizing replaced the active row’s hover tracking area");return;
            }
            for (NSNumber *close in @[@YES,@NO]) {
                CGFloat x=close.boolValue ? NSWidth(row.bounds)-15 : NSMidX(row.bounds);
                NSPoint p=[row convertPoint:NSMakePoint(x,NSMidY(row.bounds)) toView:nil];
                [row mouseMoved:[NSEvent mouseEventWithType:NSEventTypeMouseMoved location:p modifierFlags:0
                    timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:row.window.windowNumber
                    context:nil eventNumber:0 clickCount:0 pressure:0]];
                if ([[row valueForKey:@"overClose"] boolValue]!=close.boolValue) {
                    finish(@"The close target did not follow the right edge of its tab");return;
                }
            }
            // A queued mouseUp would end Chromium's divider drag. Replay
            // both observed sizes only after the divider has been released.
            static NSSize narrow;
            if (resizeStep==2) narrow=rail.frame.size;
            if (resizeStep==3) {
                NSSize wide=rail.frame.size;
                [rail setFrameSize:narrow];
                BOOL cancelled=cancelsCrossingPress(win,rail);
                [rail setFrameSize:wide];
                if (!cancelled || !cancelsCrossingPress(win,rail)) {
                    finish(@"Crossing the close target after resizing switched or closed a tab");return;
                }
            }
            sent=NO;
            resizeComplete(left);
            if (resizeStep<=6) break;
            area=nil;
            // Keep the view alive through close, like a pending AppKit event.
            closingRail=railFor(other);
            if (!BrowsyHasSnapshot(closingRail)) {
                finish(@"The other window had no tab snapshot before close");return;
            }
            [other.nativeHandle performClose:nil];
            [logText appendString:@"✓ Drag one divider without changing the other window’s sidebar or page\n"];
            [logText appendString:@"✓ Keep one hover area and track the moved tab close target\n"];
            [logText appendString:@"✓ Cancel presses crossing the close target at both divider limits\n"];
            [logText appendString:@"✓ Drag to both limits, reclaim page space, restore the widest panel and double-click to reset\n"];
            advance(@"Native sidebar tracked the import page as the window grew to 920 × 680");
            if (!originalCode || originalCode!=button(rail,@"Code")) {
                finish(@"Sidebar rebuilt an unchanged button"); return;
            }
            break;
        }
        case 12: {
            if (wins.count!=1 || closingRail.window.isVisible) break;
            if (closingRail) {
                // Check before importing, which clears every window's snapshot.
                if (BrowsyHasSnapshot(closingRail)) {
                    finish(@"A closed window kept its tab snapshot");return;
                }
                closingRail=nil;
                [logText appendString:@"✓ Release the tab snapshot while a closed sidebar is still retained\n"];
                NSMutableString *md=[NSMutableString stringWithString:@"## Large folder\n"];
                for(int i=0; i<1200; ++i) [md appendFormat:@"- [Page %d](%@%d)\n",i,url,i];
                BrowsyEdit(@{@"op":@"import_arc",@"markdown":md,@"preview":@NO});
                break;
            }
            // A disabled menu item can report a handled key equivalent.
            // Check both edges and the original selection after a round trip.
            static int toggles;
            NSWindow *window=win.nativeHandle;
            CGFloat left=contentLeft(window.contentView);
            if (toggles==1 && (left>=115 || rail)) {
                if (tries==35) {finish(@"⇧⌘L left the sidebar expanded");return;}
                break;
            }
            if (toggles<2) {
                if (!shortcut(window,@"L",37)) {finish(@"The sidebar shortcut was unavailable");return;}
                toggles++;
                break;
            }
            if (left!=221 || NSMaxX(rail.frame)!=217) {
                if (tries==70) {finish(@"⇧⌘L did not restore the sidebar width");return;}
                break;
            }
            if (!button(rail,@"Large folder")) break;
            if (![win.activeTab.title isEqual:@"Import into Browsy"]) {
                finish(@"Toggling the sidebar switched tabs");return;
            }
            [logText appendString:@"✓ Collapse and restore the sidebar with ⇧⌘L while keeping the selected page\n"];
            [button(rail,@"Large folder") performClick:nil];
            advance(@"Reuse controls through navigation and import a large folder");
            break;
        }
        case 13: {
            if (!button(rail,@"Page 0")) break;
            if ([[rail valueForKey:@"buttons"] count]>38 || button(rail,@"Page 1199")) {
                finish(@"Offscreen pages created controls"); return;
            }
            NSDictionary *summary=[rail valueForKey:@"view"];
            NSArray *page=[rail valueForKey:@"savedRows"];
            if ([summary[@"saved_count"] integerValue]<1200 || summary[@"saved"] ||
                !page.count || page.count>64 || [[rail valueForKey:@"savedStart"] integerValue]!=0) {
                finish(@"The first viewport copied the imported library");return;
            }
            NSScrollView *scroll=[rail valueForKey:@"scroll"];
            NSMutableSet *initial=[NSMutableSet set];
            for (NSButton *b in [rail valueForKey:@"buttons"]) {
                if ([b.title hasPrefix:@"Page "]) [initial addObject:b];
            }
            NSButton *held=button(rail,@"Page 0");
            held.highlighted=YES;
            [scroll.documentView scrollPoint:NSMakePoint(0,34*600)];
            if (![held.title isEqual:@"Page 0"] || held.superview) {
                finish(@"Scrolling retargeted a held mouse press");return;
            }
            held.highlighted=NO;
            NSUInteger reused=0;
            for (NSButton *b in [rail valueForKey:@"buttons"]) {
                if (![initial containsObject:b]) continue;
                NSDictionary *row=[b valueForKey:@"item"];
                if (![b.title isEqual:row[@"name"]] || ![b.toolTip isEqual:b.title] ||
                    ![b.accessibilityLabel isEqual:b.title] || [b.title isEqual:@"Page 0"]) {
                    finish(@"A recycled control still describes the previous page");return;
                }
                reused++;
            }
            if (reused<2 || !button(rail,@"Page 600")) {
                finish(@"A long scroll rebuilt every visible control");return;
            }
            NSSize size=rail.frame.size;
            NSPoint position=scroll.documentVisibleRect.origin;
            CGFloat distance=NSMinY(button(rail,@"Page 600").frame)-position.y;
            // Narrow enough to wrap four tiles onto two lines and short
            // enough for that two-row header to join the scrolling list.
            [rail setFrameSize:NSMakeSize(149,345)];
            NSButton *anchor=button(rail,@"Page 600");
            if (!anchor || NSMinY(scroll.frame)!=0 ||
                NSMinY(anchor.frame)-NSMinY(scroll.documentVisibleRect)!=distance) {
                finish(@"Wrapping favorites moved the saved page at the top of the list");return;
            }
            [rail setFrameSize:NSMakeSize(size.width,345)];
            [rail setFrameSize:size];
            if (!NSEqualPoints(position,scroll.documentVisibleRect.origin) || !button(rail,@"Page 600")) {
                finish(@"Resizing pulled the list back to a tab the user scrolled away from");return;
            }
            [logText appendString:@"✓ Preserve a manual scroll through 1,200 saved links during resize\n"];
            if (!resizeWithSelectedFavorite()) {
                finish(@"Resizing with a selected favorite lost the reading position or hid the tile at the top");return;
            }
            [logText appendString:@"✓ Keep the saved list anchored when a selected favorite starts scrolling\n"];
            [scroll.documentView scrollPoint:NSZeroPoint];
            [logText appendString:@"✓ Reuse offscreen rows without stale titles, tooltips or accessibility labels\n"];
            NSButton *source=button(rail,@"Page 1");
            if (!dragAtEdge(rail,source,YES)) {finish(@"A drag could not scroll down to an offscreen page");return;}
            if (!dragAtEdge(rail,source,NO)) {finish(@"A drag could not scroll back to the top");return;}
            [logText appendString:@"✓ Drag-scroll both ways and place the page beside the new row under the pointer\n"];
            [scroll.documentView scrollPoint:NSMakePoint(0,NSHeight(scroll.documentView.frame)-300)];
            advance(@"Limit native views and transferred rows to the viewport for 1,200 saved pages");
            break;
        }
        case 14: {
            if (!button(rail,@"Page 1199")) break;
            if (button(rail,@"Page 0") || [[rail valueForKey:@"buttons"] count]>38) {
                finish(@"Offscreen rows stayed attached"); return;
            }
            if ([[rail valueForKey:@"savedStart"] integerValue]<1100 ||
                [[rail valueForKey:@"savedRows"] count]>64) {
                finish(@"Scrolling to the last link retained the full imported library");return;
            }
            NSScrollView *scroll=[rail valueForKey:@"scroll"];
            for (NSString *name in @[@"Gmail",@"Claude",@"Build",@"New folder"]) {
                NSButton *control=button(rail,name);
                if (!control || !NSContainsRect(control.visibleRect,control.bounds) ||
                    NSMaxY([control convertRect:control.bounds toView:rail])>NSMinY(scroll.frame)) {
                    finish(@"Scrolling the imported folder hid a favorite or the window controls");return;
                }
            }
            // Even a very short panel must leave the list usable. Exercise
            // transitions in both directions without resizing the Mac desktop.
            NSSize original=rail.frame.size;
            [rail setFrameSize:NSMakeSize(original.width,210)];
            [scroll.documentView scrollPoint:NSZeroPoint];
            if (NSMinY(scroll.frame)!=0 || button(rail,@"Gmail").superview!=scroll.documentView) {
                finish(@"A short sidebar left the favorites covering its list");return;
            }
            [rail setFrameSize:original];
            if (button(rail,@"Gmail").superview!=rail) {
                finish(@"Favorites did not return to the top on resize");return;
            }
            if (win.tabs.count!=3) {finish(@"Import created live tabs");return;}
            advance(@"Keep favorites and window controls visible at the last saved page with no extra tabs");
            BrowsyOpen(first,nil);
            break;
        }
        case 15: {
            // Navigate the same live tab to a link in the middle of the
            // import, then away. Its Chromium ID stays the same throughout.
            NSDictionary *view=[rail valueForKey:@"view"];
            if (win.activeTab.uniqueID.longLongValue!=[view[@"selection"] longLongValue]) break;
            if (addressStage==0) {
                if (win.tabs.count!=4 || ![win.activeTab.title isEqual:@"New Tab"]) break;
                win.activeTab.URL=[url stringByAppendingString:@"600"];
                addressStage++;
                break;
            }
            if (addressStage==1) {
                if (![win.activeTab.title isEqual:@"Local QA"] || win.activeTab.loading.boolValue) break;
                if (![view[@"selected_saved"] isKindOfClass:NSNumber.class]) break;
                NSButton *selected=button(rail,@"Page 600");
                if (!selected || ![[selected valueForKey:@"item"][@"active"] boolValue] ||
                    !NSContainsRect(selected.visibleRect,selected.bounds)) {
                    finish(@"Navigation hid the selected link in a long folder");return;
                }
                // A partially scrolled row extends under the fixed header.
                // Release a close press just outside the list, still inside the row's bounds.
                NSScrollView *scroll=[rail valueForKey:@"scroll"];
                [scroll.documentView scrollPoint:NSMakePoint(0,NSMinY(selected.frame)+15)];
                NSPoint down=NSMakePoint(NSWidth(selected.bounds)-15,17),up=NSMakePoint(down.x,13);
                NSView *host=win.nativeHandle.contentView;
                if ([host hitTest:[selected convertPoint:down toView:host.superview]]!=selected ||
                    [host hitTest:[selected convertPoint:up toView:host.superview]]==selected) {
                    finish(@"Could not position the close control at the top of the scrolling list");return;
                }
                pressRow(selected,down,up,0);
                if (win.tabs.count!=4 || win.activeTab.uniqueID.longLongValue!=[view[@"selection"] longLongValue]) {
                    finish(@"Releasing over the fixed header closed the clipped tab underneath");return;
                }
                [logText appendString:@"✓ Cancel a close press released outside the scrolling list\n"];
                // AppKit may still send the previous row a drag callback
                // after scrolling puts the pointer over the header.
                BrowsyTestDrag *drag=[BrowsyTestDrag new];
                drag.draggingSource=button(rail,@"Page 602");
                drag.draggingLocation=[selected convertPoint:down toView:nil];
                if ([selected draggingEntered:(id)drag]!=NSDragOperationMove) {
                    finish(@"Cannot drop on the visible part of a scrolled page");return;
                }
                drag.draggingLocation=[selected convertPoint:up toView:nil];
                NSDragOperation operation=[selected draggingEntered:(id)drag];
                BOOL dropped=[selected performDragOperation:(id)drag];
                if (operation!=NSDragOperationNone || dropped || [[selected valueForKey:@"dropMark"] integerValue]) {
                    finish(@"A drop over the fixed header targeted the clipped row underneath");return;
                }
                [logText appendString:@"✓ Reject a drop outside the scrolling list and clear the marker\n"];
                win.activeTab.URL=[url stringByAppendingString:@"850"];
                addressStage++;
                break;
            }
            if (addressStage==2) {
                if (![win.activeTab.URL hasSuffix:@"/850"] || win.activeTab.loading.boolValue) break;
                NSButton *next=button(rail,@"Page 850");
                if (!next || ![[next valueForKey:@"item"][@"active"] boolValue] ||
                    !NSContainsRect(next.visibleRect,next.bounds)) break;
                clickRow(next,NO);
                if (win.tabs.count!=4 || win.activeTab.uniqueID.longLongValue!=[view[@"selection"] longLongValue]) {
                    finish(@"Following a second saved address opened a duplicate tab");return;
                }
                [logText appendString:@"✓ Follow a second link on the same site and reuse the original tab\n"];
                win.activeTab.URL=BrowsySettingsURL;
                addressStage++;
                break;
            }
            if (addressStage==3) {
                if (![win.activeTab.title isEqual:@"Browsy Settings"] || win.activeTab.loading.boolValue) break;
                if ([view[@"selected_saved"] isKindOfClass:NSNumber.class]) break;
                // Chromium can commit the URL before it supplies the title.
                // Check layout as soon as that title reaches the sidebar.
                if (![[view[@"tabs"] valueForKey:@"name"] containsObject:win.activeTab.title]) break;
                NSButton *selected=button(rail,@"Browsy Settings");
                if (!selected || ![[selected valueForKey:@"item"][@"active"] boolValue] ||
                    !NSContainsRect(selected.visibleRect,selected.bounds)) {
                    finish(@"Navigation away from a saved site hid the live tab");return;
                }
                BrowsyClose(first,view[@"selection"]);
                [logText appendString:@"✓ Reveal a saved page and return to live tabs on same-tab navigation\n"];
                addressStage++;
                break;
            }
            if (win.tabs.count!=3 || ![win.activeTab.URL isEqual:BrowsyImportURL]) break;
            [[rail valueForKey:@"list"] scrollPoint:NSZeroPoint];
            NSButton *large=button(rail,@"Large folder");
            if (!large) break;
            [large performClick:nil];
            if (drop(button(rail,@"From Arc"),button(rail,@"Work"),0.5)) {
                finish(@"A folder could be dropped on a child");return;
            }
            if (!dragRow(button(rail,@"Gmail"),button(rail,@"Claude"),0.9)) {
                finish(@"Could not move a favorite");return;
            }
            advance(@"Reorder favorite tiles across a resize and reject a circular move");
            break;
        }
        case 16: {
            NSButton *import=button(rail,@"Import into Browsy");
            if (!import || !firstTab(rail)) break;
            if (![[[rail valueForKey:@"buttons"] firstObject] isEqual:button(rail,@"Calendar")]) break;
            if (!dragRow(import,firstTab(rail),0.1)) {finish(@"Cannot drag a live tab");return;}
            advance(@"Drop a live tab above another");
            break;
        }
        case 17: {
            if (![firstTab(rail).title isEqual:@"Import into Browsy"]) break;
            if (![win.tabs.firstObject.URL isEqual:BrowsyImportURL] ||
                ![win.activeTab.URL isEqual:BrowsyImportURL]) {
                finish(@"Live drag changed the sidebar without moving the selected tab in Chromium");return;
            }
            // Move the next two identical Start Page tabs in the opposite
            // direction. Their ids distinguish the tabs even with equal titles.
            NSMutableArray<NSButton *> *rows=[NSMutableArray array];
            for (NSButton *row in [rail valueForKey:@"buttons"])
                if ([[row valueForKey:@"kind"] isEqual:@"tab"]) [rows addObject:row];
            NSArray<id<BrowsyTab>> *before=win.tabs;
            if (rows.count!=3 || before.count!=3 || !dragRow(rows[1],rows[2],0.9) ||
                ![win.tabs.lastObject.uniqueID isEqual:before[1].uniqueID] ||
                ![win.activeTab.uniqueID isEqual:before[0].uniqueID]) {
                finish(@"Moving an inactive tab below its neighbor changed selection or order");return;
            }
            if (!dragRow(button(rail,@"Local test"),button(rail,@"Code"),0.5)) {
                finish(@"Could not move a saved page to a collapsed folder");return;
            }
            advance(@"Move active and inactive tabs in Chromium, keep selection and move a saved page");
            break;
        }
        case 18: {
            if (button(rail,@"Local test")) break;
            [button(rail,@"Code") performClick:nil];
            BrowsyOpen(first,[url stringByAppendingString:@"drop"]);
            advance(@"Expand the destination and open a second local page");
            break;
        }
        case 19: {
            NSButton *live=button(rail,@"Local QA"),*saved=button(rail,@"Local test");
            if (!live || !saved) break;
            if (!dragRow(live,saved,0.08)) { finish(@"Could not save a dragged tab");return; }
            advance(@"Save an open tab immediately before a saved page");
            break;
        }
        case 20: {
            NSButton *live=button(rail,@"Local QA"),*saved=button(rail,@"Local test");
            if (!live || !saved || ![[live valueForKey:@"kind"] isEqual:@"saved"]) break;
            if (NSMaxY(live.frame)!=NSMinY(saved.frame) || win.tabs.count!=4) {
                finish(@"Incorrect row order or duplicated tab after drop");return;
            }
            advance(@"Drop kept the tab active without duplicating it");
            NSMenu *app=NSApp.mainMenu.itemArray.firstObject.submenu;
            NSMenuItem *settings=[app itemWithTitle:@"Settings…"];
            if (!settings || ![NSApp sendAction:settings.action to:settings.target from:settings]) {
                finish(@"No Settings command in the app menu");return;
            }
            break;
        }
        case 21: {
            static NSString *settingsTab;
            static BOOL checkedHelp;
            if (![win.activeTab.title isEqual:@"Browsy Settings"]) {
                if (tries==60) {
                    NSMenuItem *item=[NSApp.mainMenu.itemArray.firstObject.submenu itemWithTitle:@"Settings…"];
                    [logText appendFormat:@"Settings action %@, %lu windows, active title %@\n",
                        NSStringFromSelector(item.action),(unsigned long)wins.count,win.activeTab.title];
                }
                break;
            }
            if (win.tabs.count!=5) {finish(@"Opened duplicate settings tabs"); return;}
            if (!settingsTab) {
                settingsTab=win.activeTab.uniqueID;
                BrowsyShowPage(first,BrowsySettingsURL);
                NSMenuItem *help=[NSApp.helpMenu itemWithTitle:@"Browsy Help"];
                if (!help || ![NSApp sendAction:help.action to:help.target from:help]) {
                    finish(@"The Browsy Help command was unavailable");return;
                }
                break;
            }
            if (![settingsTab isEqual:win.activeTab.uniqueID]) {
                finish(@"Help or Settings switched to a different tab");return;
            }
            if (!checkedHelp) {
                if (![win.activeTab.URL isEqual:[BrowsySettingsURL stringByAppendingString:@"#shortcuts"]]) break;
                checkedHelp=YES;
                BrowsyShowPage(first,BrowsySettingsURL);
                break;
            }
            if (![win.activeTab.URL isEqual:BrowsySettingsURL] || win.activeTab.loading.boolValue) break;
            [logText appendString:@"✓ Switch from Settings to Help and back without another tab\n"];
            NSButton *large=button(rail,@"Large folder");
            if (!large) {finish(@"Large folder missing before restart"); return;}
            [large performClick:nil];
            advance(@"Open local Settings from the application menu and reuse the same tab");
            finish(@"PASS");return;
        }
        case 22: {
            if (win.tabs.count!=5 || ![win.activeTab.URL isEqual:BrowsySettingsURL] ||
                win.activeTab.loading.boolValue || ![win.activeTab.title isEqual:@"Browsy Settings"]) break;
            if (!sawRestoredSelection) {
                // Chromium can finish before the next sidebar update. Wait for
                // the selected model row, never for its button or scroll offset.
                NSDictionary *view=[rail valueForKey:@"view"], *selected=nil;
                for (NSDictionary *row in view[@"tabs"]) {
                    if ([row[@"active"] boolValue]) {selected=row;break;}
                }
                NSNumber *tab=@(win.activeTab.uniqueID.longLongValue);
                if (![view[@"selection"] isEqual:tab] || ![selected[@"tab"] isEqual:tab] ||
                    ![selected[@"name"] isEqual:win.activeTab.title]) {
                    if (tries==90) {finish(@"The restored Settings tab never reached the sidebar model");return;}
                    break;
                }
                if (!restoredSelectionVisible(rail,selected)) {
                    finish(@"The restored selection was hidden below 1,200 saved links");return;
                }
                if (!button(rail,@"Page 1199")) {finish(@"Large folder was not expanded");return;}
                [logText appendString:@"✓ Reveal the active tab on restart with 1,200 expanded links\n"];

                // Replay the real rows in two batches. Settings can be ready
                // before the preceding tabs are restored or finish rebinding.
                NSMutableDictionary *complete=[view mutableCopy];
                complete[@"revision"]=rail.revision;
                NSMutableDictionary *partial=[complete mutableCopy];
                partial[@"tabs"]=@[selected];
                NSArray *windows=[rail valueForKey:@"windows"];
                [rail update:partial windows:windows];
                if (!restoredSelectionVisible(rail,selected)) {
                    finish(@"The first restored tab was clipped");return;
                }
                [rail update:complete windows:windows];
                if (!restoredSelectionVisible(rail,selected)) {
                    finish(@"Restoring earlier tabs pushed the selection below the viewport");return;
                }
                NSScrollView *scroll=[rail valueForKey:@"scroll"];
                [scroll.documentView scrollPoint:NSZeroPoint];
                [rail update:partial windows:windows];
                [rail update:complete windows:windows];
                if (NSMinY(scroll.contentView.bounds)!=0 || !button(rail,@"Page 0")) {
                    finish(@"Restoring tabs moved the list after a manual scroll");return;
                }
                [logText appendString:@"✓ Keep a visible selection in reach during staged restore and preserve manual scrolling\n"];
                sawRestoredSelection=YES;
                break;
            }
            if (button(rail,@"Page 0")) {
                [button(rail,@"Large folder") performClick:nil];
                break;
            }
            NSButton *personal=button(rail,@"Personal");
            if (!personal || !button(rail,@"Local test") || !button(rail,@"Local QA") || win.tabs.count!=5) break;
            // Only the home page served the orange icon. Its shortcut is
            // closed, so displaying it here must use the disposable cache.
            NSButton *home=button(rail,@"Local test");
            if (![[home valueForKey:@"favicon"] image]) {
                if (tries==90) {finish(@"Missing cached site icon after restart");return;}
                break;
            }
            if (!hasIconColor(home,2,YES) || [[home valueForKey:@"item"][@"tab"] longLongValue]) {
                finish(@"Lost the original icon color or opened the closed shortcut");return;
            }
            [logText appendString:@"✓ Draw the local site's cached icon in color without opening its closed bookmark\n"];
            if (![win.tabs.firstObject.URL isEqual:BrowsyImportURL] ||
                ![firstTab(rail).title isEqual:@"Import into Browsy"]) {
                finish(@"The dragged tab did not retain its first position across restart");return;
            }
            if ([[rail valueForKey:@"buttons"] firstObject]!=button(rail,@"Calendar") ||
                button(rail,@"Journal") || button(rail,@"Notes")) {
                finish(@"Favorites or folder collapse state was lost at restart");return;
            }
            clickRow(personal,NO);
            advance(@"Relaunch with Settings active, dragged tab order, saved pages, favorites and a collapsed Space");
            break;
        }
        case 23: {
            NSButton *nested=button(rail,@"Notes");
            if (!nested) break;
            clickRow(nested,NO);
            advance(@"Expand the nested folder after deleting the original export");
            break;
        }
        case 24: {
            NSButton *page=button(rail,@"Journal");
            if (!page) break;
            if (win.tabs.count!=5) { finish(@"Expanding a folder opened a tab");return; }
            clickRow(page,NO);
            advance(@"Open the imported page on demand");
            break;
        }
        case 25: {
            if (win.tabs.count!=6 || ![win.activeTab.title isEqual:@"Opened after restart"]) break;
            if (![win.activeTab.URL isEqual:[url stringByAppendingString:@"journal"]]) {
                finish(@"Unexpected imported destination");return;
            }
            advance(@"Loaded the exact imported URL in the restored window");
            if (!shortcut(win.nativeHandle,@"t",17)) {finish(@"New tab shortcut was unavailable");return;}
            break;
        }
        case 26: {
            if (win.tabs.count!=7 || ![win.activeTab.title isEqual:@"New Tab"]) break;
            win.activeTab.URL=[url stringByAppendingString:@"reopen"];
            advance(@"Use the New Tab menu shortcut");
            break;
        }
        case 27: {
            if (![win.activeTab.title isEqual:@"Reopen fixture"]) break;
            // Headless Chromium has an internal key window, but macOS has
            // no active browser to receive the Close Tab menu command.
            if (NSApp.isActive && win.nativeHandle==NSApp.keyWindow) {
                if (!shortcut(win.nativeHandle,@"w",13)) {finish(@"Close tab shortcut was unavailable");return;}
                advance(@"Close a local page with the menu shortcut");
            } else {
                NSButton *fixture=button(rail,@"Reopen fixture");
                if (!fixture) break;
                clickRow(fixture,YES);
                advance(@"Close the local page from the sidebar in the inactive browser");
            }
            break;
        }
        case 28: {
            if (win.tabs.count!=6) break;
            if (!shortcut(win.nativeHandle,@"T",17)) {finish(@"Reopen tab shortcut was unavailable");return;}
            advance(@"Choose Reopen Closed Tab");
            break;
        }
        case 29: {
            if (win.tabs.count!=7 || ![win.activeTab.title isEqual:@"Reopen fixture"]) break;
            if (![win.activeTab.URL isEqual:[url stringByAppendingString:@"reopen"]]) {
                finish(@"Reopened a different page");return;
            }
            if (!rail || !button(rail,@"Reopen fixture")) break;
            expandedLeft=contentLeft(win.nativeHandle.contentView);
            if (expandedLeft<115 || !pressTabToggle(win.nativeHandle.contentView,@"Minimize Tabs")) {
                finish(@"Could not minimize the expanded tab panel");return;
            }
            advance(@"The reopened page was active at its original address");
            break;
        }
        case 30: {
            NSView *host=win.nativeHandle.contentView;
            CGFloat left=contentLeft(host);
            if (rail || left<=0 || left>=115) break;
            // Keep waking the loop for several timer periods. There is no
            // visible sidebar to update until the next expansion.
            extern NSUInteger BrowsyTabCheckCount;
            static NSUInteger checks;
            static NSTimeInterval collapsedAt;
            NSTimeInterval now=NSProcessInfo.processInfo.systemUptime;
            if (!collapsedAt) {
                collapsedAt=now;
                checks=BrowsyTabCheckCount;
            }
            if (now-collapsedAt<0.65) break;
            if (checks!=BrowsyTabCheckCount) {
                finish(@"The collapsed sidebar kept scanning browser windows");return;
            }
            [logText appendString:@"✓ Stop background tab checks while all sidebars are collapsed\n"];
            if (!pressTabToggle(host,@"Expand Tabs")) {finish(@"Expand Tabs unavailable");return;}
            advance(@"Minimize Tabs hid the sidebar and widened the page");
            break;
        }
        case 31: {
            if (!button(rail,@"Local test") || !button(rail,@"Reopen fixture")) break;
            if (contentLeft(win.nativeHandle.contentView)!=expandedLeft) break;
            if (win.tabs.count!=7 || ![win.activeTab.URL isEqual:[url stringByAppendingString:@"reopen"]]) {
                finish(@"Tab count or selection changed on expanding the sidebar");return;
            }
            advance(@"Expand Tabs restored the original width, saved pages and active tab");
            NSDictionary *code=[button(rail,@"Code") valueForKey:@"item"];
            NSDictionary *local=[button(rail,@"Local test") valueForKey:@"item"];
            NSDictionary *github=[button(rail,@"GitHub") valueForKey:@"item"];
            if (!local || !github || !code) {finish(@"Missing links for the folder test");return;}
            NSDictionary *added=BrowsyRequest(@{@"op":@"add",@"parent":code[@"id"],@"name":@"Testing",
                                            @"before":local[@"id"]});
            if (!added[@"id"]) {finish(@"Could not insert a group");return;}
            BrowsyEdit(@{@"op":@"move",@"id":github[@"id"],@"parent":added[@"id"]});
            break;
        }
        case 32: {
            NSButton *group=button(rail,@"Testing"), *github=button(rail,@"GitHub"), *local=button(rail,@"Local test");
            if (!group || !github || !local) break;
            if (NSMaxY(group.frame)!=NSMinY(github.frame) || NSMaxY(github.frame)!=NSMinY(local.frame)) {
                finish(@"Inserted the group at a different position");return;
            }
            BrowsyEdit(@{@"op":@"remove",@"id":[group valueForKey:@"item"][@"id"]});
            advance(@"Insert a group between saved pages and move a link into it");
            break;
        }
        case 33: {
            if (button(rail,@"Testing")) break;
            NSButton *github=button(rail,@"GitHub"), *local=button(rail,@"Local test");
            if (!github || !local || NSMaxY(github.frame)!=NSMinY(local.frame) || win.tabs.count!=7) {
                finish(@"Dissolving a folder moved its pages to a different position");return;
            }
            advance(@"Dissolve the group in place without moving pages or opening a tab");
            if (![win.givenName isEqual:@"Build"] || !button(rail,@"Build")) {
                finish(@"A named window lost its name after restart");return;
            }
            first=rail.windowID;
            BrowsyNewWindow();
            break;
        }
        case 34: {
            if (wins.count!=2) break;
            id<BrowsyWindow> other=wins.firstObject.uniqueID.longLongValue==first.longLongValue?wins.lastObject:wins.firstObject;
            if (!railFor(other)) break;
            second=railFor(other).windowID;
            other.givenName=@"Research";
            other.activeTab.URL=[url stringByAppendingString:@"research"];
            BrowsyRefresh();
            advance(@"Keep the name of a restored window and set up a second workspace");
            break;
        }
        case 35: {
            id<BrowsyWindow> other=BrowsyFindWindow(second);
            if (![other.activeTab.title isEqual:@"Research fixture"] || !button(railFor(other),@"Research")) break;
            static NSUInteger stage;
            NSArray *reviews=@[@"Review a Chrome HTML export, cancel, then save it without opening any tabs",
                @"Review a dated Arc JSON backup, cancel, then import only the selected file",
                @"Review the current Arc sidebar, cancel, then save its folders without opening any tabs",
                @"Choose one Chrome profile and import only its local bookmarks after review"];
            importSource=stage==0?ExportFile:stage==1?ArcBackup:LocalProfile;
            ImportState state=importAfterCancel(stage==0 || stage==3);
            if (state==Waiting) break;
            if (state==Failed) {
                finish([@"Could not " stringByAppendingString:reviews[stage]]);return;
            }
            [logText appendFormat:@"✓ %@\n",reviews[stage]];
            tries=0;
            if (++stage<reviews.count) break;
            if (other.tabs.count!=1 || win.tabs.count!=7) {finish(@"Windows shared tab lists");return;}
            advance(@"Quit with different active pages in two named windows");
            finish(@"PASS");return;
        }
        case 36: {
            id<BrowsyWindow> build=nil,research=nil;
            for (id<BrowsyWindow> candidate in wins) {
                if ([candidate.givenName isEqual:@"Build"]) build=candidate;
                if ([candidate.givenName isEqual:@"Research"]) research=candidate;
            }
            if (!build || !research || wins.count!=2 || !button(railFor(build),@"Build") ||
                !button(railFor(research),@"Research")) break;
            if (build.tabs.count!=7 || research.tabs.count!=1 ||
                ![build.activeTab.URL isEqual:[url stringByAppendingString:@"reopen"]] ||
                ![research.activeTab.URL isEqual:[url stringByAppendingString:@"research"]]) {
                finish(@"Restored the wrong tabs in a named window");return;
            }
            for (id<BrowsyWindow> restored in wins) {
                BrowsyRail *restoredRail=railFor(restored);
                if (restoredRail.view[@"folders"] || [restoredRail valueForKey:@"folderCache"]) {
                    finish(@"Restoring a window loaded every folder destination");return;
                }
                NSArray *folders=[[restoredRail folderDestinations] valueForKey:@"name"];
                if (![folders containsObject:@"Recovery"] || ![folders containsObject:@"Open tabs"] ||
                    button(railFor(restored),@"Open tabs")) {
                    finish(@"The restored Arc backup was missing or expanded");return;
                }
                if (![folders containsObject:@"Development"] || ![folders containsObject:@"Pinned"] ||
                    ![folders containsObject:@"API reference"] || button(railFor(restored),@"API reference")) {
                    finish(@"The restored Arc sidebar was missing or expanded");return;
                }
                if (![folders containsObject:@"From Chrome"] || ![folders containsObject:@"From Chrome · Profile 2"] ||
                    ![folders containsObject:@"Bookmarks bar"] ||
                    ![folders containsObject:@"Code & Design"] || button(railFor(restored),@"Bookmarks bar") ||
                    ![folders containsObject:@"Projects"] || button(railFor(restored),@"Projects")) {
                    finish(@"The restored Chrome tree was missing or expanded");return;
                }
                if (!button(railFor(restored),@"Local test") ||
                    [[railFor(restored) valueForKey:@"windows"] count]!=2) {
                    finish(@"A restored sidebar lost the saved tree or window switcher entries");return;
                }
            }
            first=railFor(research).windowID;
            second=railFor(build).windowID;
            savedTab=@(research.activeTab.uniqueID.longLongValue);
            clickRow(button(railFor(research),@"Local test"),NO);
            advance(@"Restore two named windows with shared folders, independent tab counts and active URLs");
            break;
        }
        case 37: {
            if (win.tabs.count!=1 || win.activeTab.uniqueID.longLongValue!=savedTab.longLongValue) {
                finish(@"Clicking a restored project opened a duplicate page");return;
            }
            if (![[button(rail,@"Local test") valueForKey:@"item"][@"tab"] isEqual:savedTab]) break;
            if (![win.activeTab.URL isEqual:[url stringByAppendingString:@"research"]]) {
                finish(@"Resuming the project reset its address");return;
            }
            BrowsyOpen(first,[url stringByAppendingString:@"first-project"]);
            BrowsyOpen(first,[url stringByAppendingString:@"second-project"]);
            BrowsyClose(first,savedTab);
            advance(@"Return to the only restored project in this window without resetting its path");
            break;
        }
        case 38: {
            NSButton *local=button(rail,@"Local test");
            NSArray *live=[rail valueForKey:@"view"][@"tabs"];
            if (!local || [[local valueForKey:@"item"][@"tab"] longLongValue] || live.count!=2) break;
            BOOL ready=YES;
            for (NSDictionary *page in live)
                if (![page[@"url"] hasSuffix:@"-project"] || [page[@"loading"] boolValue]) ready=NO;
            if (!ready) break;
            homeID=[local valueForKey:@"item"][@"id"];
            homeParent=[local valueForKey:@"item"][@"parent"];
            clickRow(local,NO);
            advance(@"Open the shortcut with two different projects on the same server");
            break;
        }
        case 39: {
            if (win.tabs.count!=3) {finish(@"The sidebar took over an ambiguous project tab");return;}
            if (![win.activeTab.URL isEqual:url] || win.activeTab.loading.boolValue) break;
            NSSet *addresses=[NSSet setWithArray:[win.tabs valueForKey:@"URL"]];
            if (![addresses containsObject:[url stringByAppendingString:@"first-project"]] ||
                ![addresses containsObject:[url stringByAppendingString:@"second-project"]] ||
                BrowsyFindWindow(second).tabs.count!=7) {
                finish(@"A project or a tab in the other window was lost");return;
            }
            advance(@"Keep both ambiguous projects intact and open the saved home separately");
            if (!pressTabToggle(win.nativeHandle.contentView,@"Minimize Tabs")) {
                finish(@"Could not collapse the research window");return;
            }
            break;
        }
        case 40: {
            if (rail || contentLeft(win.nativeHandle.contentView)>=115) break;
            id<BrowsyWindow> other=BrowsyFindWindow(second);
            BrowsyRail *build=railFor(other);
            NSArray *live=other.tabs;
            // Research can be ready while Build is still restoring. Let a
            // complete refresh observe the seven finished tabs before using
            // view identity to check that renaming does no extra work.
            if (!build.view || live.count!=7 || [[live valueForKey:@"loading"] containsObject:@YES]) {
                tabsBeforeRename=nil;
                break;
            }
            if (tabsBeforeRename!=build.view) {
                tabsBeforeRename=build.view;
                BrowsyRefresh();
                break;
            }
            other.givenName=@"Code review";
            BrowsyRefresh();
            advance(@"Rename a window while the tab panel is collapsed");
            break;
        }
        case 41: {
            id<BrowsyWindow> other=BrowsyFindWindow(second);
            BrowsyRail *renamed=railFor(other);
            if (![other.givenName isEqual:@"Code review"] ||
                ![button(renamed,@"Code review").accessibilityLabel isEqual:@"Code review"]) break;
            if (tabsBeforeRename!=renamed.view) {
                finish([tabsBeforeRename isEqual:renamed.view] ?
                    @"A window rename rebuilt unchanged tabs" : @"The restored tab list changed during rename");
                return;
            }
            if (!pressTabToggle(win.nativeHandle.contentView,@"Expand Tabs")) {
                finish(@"Could not expand the research window");return;
            }
            advance(@"Reopen the panel from the other window");
            break;
        }
        case 42: {
            BrowsyRail *changed=railFor(BrowsyFindWindow(second));
            if (!button(rail,@"Research") || !changed) break;
            if (![[[rail valueForKey:@"windows"] valueForKey:@"name"] containsObject:@"Code review"]) {
                finish(@"The expanded sidebar missed the other window's new name");return;
            }
            if (![button(changed,@"Code review").accessibilityLabel isEqual:@"Code review"]) {
                finish(@"The renamed window missed its new title");return;
            }
            if (tabsBeforeRename!=changed.view) {
                finish(@"Reopening the other sidebar replaced the renamed window's tab list");return;
            }
            advance(@"Refresh the other window's name on expansion without rebuilding unchanged tabs");
            id<BrowsyTab> selected=win.activeTab;
            savedTab=@(selected.uniqueID.longLongValue);
            id<BrowsyTab> background=BrowsyOpen(first,[url stringByAppendingString:@"watch"]);
            watchTab=@(background.uniqueID.longLongValue);
            win.activeTab=selected;
            break;
        }
        case 43: {
            if (win.tabs.count!=4 || win.activeTab.uniqueID.longLongValue!=savedTab.longLongValue) {
                finish(@"The background build replaced the selected project");return;
            }
            // Observe three separate states of the same background tab. The
            // next change waits until AppKit has displayed the previous one.
            static NSUInteger updates;
            if (updates<2) {
                NSString *name=updates ? @"Finished build" : @"Pending build";
                NSButton *current=button(rail,name);
                NSDictionary *state=[current valueForKey:@"item"];
                if (![state[@"url"] isEqual:[url stringByAppendingString:@"watch"]] ||
                    [state[@"loading"] boolValue]) break;
                if (![state[@"tab"] isEqual:watchTab] || ![current.toolTip isEqual:name] ||
                    ![current.accessibilityLabel isEqual:name]) {
                    finish(@"A background title changed the tab identity or left a stale label");return;
                }
                NSString *signal=updates ? @"watch-route" : @"watch-title";
                NSString *file=[result.stringByDeletingLastPathComponent stringByAppendingPathComponent:signal];
                if (![@"ready" writeToFile:file atomically:YES encoding:NSUTF8StringEncoding error:NULL]) {
                    finish(@"Could not signal a background page change");return;
                }
                updates++;
                tries=0;
                break;
            }
            NSString *route=[url stringByAppendingString:@"builds/123"];
            NSButton *row=button(rail,@"Finished build");
            NSDictionary *item=[row valueForKey:@"item"];
            if (![item[@"url"] isEqual:route] || [item[@"loading"] boolValue]) {
                if (tries<90) break;
                finish(@"The sidebar missed a background page's new title, address or loading state");
                return;
            }
            // A row just below the viewport can already have a button.
            // Scroll like a user before clicking through the real hit target.
            [row scrollRectToVisible:row.bounds];
            row=button(rail,@"Finished build");
            if (!reachable(win.nativeHandle.contentView,row) ||
                ![[row valueForKey:@"item"][@"tab"] isEqual:watchTab]) {
                finish(@"The background tab was unreachable or changed identity after scrolling");return;
            }
            clickRow(row,NO);
            if (win.activeTab.uniqueID.longLongValue!=watchTab.longLongValue ||
                ![win.activeTab.URL isEqual:route] || win.tabs.count!=4) {
                finish(@"The updated row did not select its original tab");return;
            }
            advance(@"Follow a background title change and a separate same-title navigation without switching tabs");
            break;
        }
        case 44: {
            for (NSString *folder in @[@"From Arc",@"Bookmarks",@"Arc Reading"]) {
                NSButton *parent=button(rail,folder);
                if (!parent) break;
                if ([[parent valueForKey:@"item"][@"collapsed"] boolValue]) {
                    clickRow(parent,NO);
                    break;
                }
            }
            NSButton *history=button(rail,@"View past pages");
            if (!history) break;
            clickRow(history,NO);
            advance(@"Open an imported History shortcut in the test profile");
            break;
        }
        case 45: {
            if (![win.activeTab.URL isEqual:@"chrome://history/"] || win.activeTab.loading.boolValue) break;
            if (win.tabs.count!=5) {finish(@"Expected one History tab");return;}
            clickRow(button(rail,@"View past pages"),NO);
            if (win.tabs.count!=5) {finish(@"The History action duplicated a manager page");return;}
            clickRow(button(rail,@"Open fresh"),NO);
            advance(@"Reuse History and invoke the imported New Tab action");
            break;
        }
        case 46: {
            if (win.tabs.count!=6 || ![win.activeTab.title isEqual:@"New Tab"]) break;
            for (NSString *name in @[@"View past pages",@"Open fresh"]) {
                if ([[button(rail,name) valueForKey:@"item"][@"tab"] longLongValue]) {
                    finish(@"A saved browser action absorbed a live tab");return;
                }
            }
            advance(@"Keep live tabs independent of browser actions");
            if (!pressTabToggle(win.nativeHandle.contentView,@"Minimize Tabs")) {
                finish(@"Could not collapse the sidebar before resizing");return;
            }
            break;
        }
        case 47: {
            static BOOL checking;
            NSView *host=win.nativeHandle.contentView;
            if (checking || rail || contentLeft(host)>=115 || !railFor(BrowsyFindWindow(second))) break;
            for (NSView *view in host.subviews) {
                if ([view isKindOfClass:BrowsyRail.class] && ([(BrowsyRail *)view folderDestinations] ||
                    [view valueForKey:@"folderCache"] || [view valueForKey:@"folderParents"])) {
                    finish(@"The collapsed sidebar still held folder destinations");return;
                }
            }
            for (NSView *page in host.subviews) {
                if (page.hidden || NSIsEmptyRect(page.bounds) ||
                    ![page isKindOfClass:NSClassFromString(@"WebContentsViewCocoa")]) continue;
                extern BOOL BrowsyDetachCollapsedRail(NSWindow *window);
                if (!BrowsyDetachCollapsedRail(win.nativeHandle)) {
                    finish(@"Could not simulate a window restored with a collapsed sidebar");return;
                }
                checking=YES;
                checkResizeWork(page,0,^{
                    advance(@"Resize a window restored collapsed without scanning the other window's tabs");
                    if (!pressTabToggle(host,@"Expand Tabs")) finish(@"Could not expand the restored sidebar");
                });
                break;
            }
            break;
        }
        case 48: {
            if (!button(rail,@"Research") || win.activeTab.uniqueID.longLongValue!=
                [[rail valueForKey:@"view"][@"selection"] longLongValue]) break;
            // Save the first project independently. Its second copy will
            // be the only ordinary tab, but both have that saved address.
            NSString *address=[url stringByAppendingString:@"first-project"];
            for (id<BrowsyTab> tab in win.tabs)
                if ([tab.URL isEqual:address]) projectTab=@(tab.uniqueID.longLongValue);
            if (!projectTab || !homeID || !homeParent) {finish(@"Missing local project fixture");return;}
            for (id<BrowsyTab> tab in win.tabs)
                if (tab.uniqueID.longLongValue!=projectTab.longLongValue)
                    BrowsyClose(first,@(tab.uniqueID.longLongValue));
            BrowsyEdit(@{@"op":@"add",@"parent":homeParent,@"name":@"Saved project",@"url":address,
                         @"window":first,@"tab":projectTab});
            projectCopy=@(BrowsyOpen(first,address).uniqueID.longLongValue);
            advance(@"Attach the restored sidebar on first expansion");
            break;
        }
        case 49: {
            NSDictionary *live=[rail.view[@"tabs"] firstObject];
            if (win.tabs.count!=2 || [rail.view[@"tabs"] count]!=1 || ![live[@"tab"] isEqual:projectCopy] ||
                ![live[@"url"] isEqual:[url stringByAppendingString:@"first-project"]] || [live[@"loading"] boolValue]) break;
            [[rail valueForKey:@"list"] scrollPoint:NSZeroPoint];
            NSButton *home=button(rail,@"Local test");
            NSDictionary *root=[home valueForKey:@"item"];
            NSDictionary *project=[button(rail,@"Saved project") valueForKey:@"item"];
            projectID=project[@"id"];
            if (!projectID || ![project[@"tab"] isEqual:projectTab] || [projectCopy isEqual:projectTab] ||
                ![root[@"id"] isEqual:homeID] || ![root[@"url"] isEqual:url] || [root[@"tab"] longLongValue] ||
                !reachable(win.nativeHandle.contentView,home)) {
                finish(@"Expected a sleeping home, an open saved project and one ordinary copy");return;
            }
            clickRow(home,NO);
            if (win.tabs.count!=3) {
                finish(@"The saved home reused a duplicate of an independently saved project");return;
            }
            advance(@"Open the saved home separately from two copies of a saved project");
            break;
        }
        case 50: {
            if (![win.activeTab.URL isEqual:url] || win.activeTab.loading.boolValue) break;
            if (!keptProjectCopies(win)) {finish(@"Opening the home changed a saved project copy");return;}
            BrowsyClose(first,@(win.activeTab.uniqueID.longLongValue));
            NSNumber *before=[rail.view[@"favorites"] firstObject][@"id"];
            if (!before || [rail.view[@"favorites"] count]>=9) {finish(@"Missing initial favorites");return;}
            BrowsyEdit(@{@"op":@"move",@"id":homeID,@"parent":@1,@"before":before});
            advance(@"Keep the saved project binding and its ordinary copy after opening the home");
            break;
        }
        case 51: {
            // Confirm the loopback URL occupies the first slot before
            // sending the key through the hidden sidebar's shortcuts path.
            NSDictionary *pin=[rail.view[@"favorites"] firstObject];
            if (![pin[@"id"] isEqual:homeID] || ![pin[@"url"] isEqual:url] || [pin[@"tab"] longLongValue]) break;
            if (!pressTabToggle(win.nativeHandle.contentView,@"Minimize Tabs")) {
                finish(@"Could not collapse the panel with the local home pinned");return;
            }
            advance(@"Pin the local home first and collapse the sidebar");
            break;
        }
        case 52: {
            if (rail || win.tabs.count!=2 || contentLeft(win.nativeHandle.contentView)>=115) break;
            NSEvent *key=[NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint
                modifierFlags:NSEventModifierFlagCommand timestamp:NSProcessInfo.processInfo.systemUptime
                windowNumber:win.nativeHandle.windowNumber context:nil characters:@"1"
                charactersIgnoringModifiers:@"1" isARepeat:NO keyCode:0x12];
            if (key.window!=win.nativeHandle || !BrowsyHandleNumberKey(key) || win.tabs.count!=3) {
                finish(@"Collapsed ⌘1 failed to open the home separately from the duplicate saved project");return;
            }
            advance(@"Open the same home with ⌘1 while collapsed");
            break;
        }
        case 53: {
            if (![win.activeTab.URL isEqual:url] || win.activeTab.loading.boolValue) break;
            if (rail || !keptProjectCopies(win)) {finish(@"Collapsed ⌘1 changed a saved project copy");return;}
            savedTab=@(win.activeTab.uniqueID.longLongValue);
            BrowsyEdit(@{@"op":@"move",@"id":homeID,@"parent":homeParent});
            BrowsyEdit(@{@"op":@"remove",@"id":projectID});
            // Leave just the saved home. Closing the last tab avoids a
            // multi-tab confirmation sheet in the background application.
            for (id<BrowsyTab> tab in win.tabs)
                if (tab.uniqueID.longLongValue!=savedTab.longLongValue)
                    BrowsyClose(first,@(tab.uniqueID.longLongValue));
            advance(@"Keep both project tabs and their identities after using the pin");
            break;
        }
        case 54: {
            if (rail || win.tabs.count!=1 || ![win.activeTab.URL isEqual:url]) break;
            // Recreate a window restored collapsed that has never rendered.
            extern BOOL BrowsyDetachCollapsedRail(NSWindow *window);
            if (!BrowsyDetachCollapsedRail(win.nativeHandle)) {
                finish(@"The collapsed window still has a sidebar");return;
            }
            BrowsyRequest(@{@"op":@"forget",@"window":first});
            NSEvent *key=[NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint
                modifierFlags:NSEventModifierFlagCommand timestamp:NSProcessInfo.processInfo.systemUptime
                windowNumber:win.nativeHandle.windowNumber context:nil characters:@"9"
                charactersIgnoringModifiers:@"9" isARepeat:NO keyCode:0x19];
            if (key.window!=win.nativeHandle || !BrowsyHandleNumberKey(key) || railFor(win) ||
                ![BrowsyRequest(@{@"op":@"bound_tab",@"id":homeID,@"window":first})[@"tab"] longLongValue]) {
                finish(@"The shortcut did not resolve saved tabs in a window without a sidebar");return;
            }
            BrowsyClose(first,savedTab);
            advance(@"Resolve ⌘9 before a restored window's first expansion");
            break;
        }
        case 55: {
            if (win || wins.count!=1) {
                if (tries==90) [logText appendFormat:@"After closing the last tab, %tu windows, %tu remaining tabs\n",
                                wins.count,win.tabs.count];
                break;
            }
            if (![BrowsyRequest(@{@"op":@"bound_tab",@"id":homeID,@"window":first})[@"tab"] isEqual:@0]) {
                finish(@"A closed window retained the bindings created by a shortcut");return;
            }
            advance(@"Release saved tab bindings when a window closes without expanding");
            finish(@"PASS");return;
        }
    }
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,40*NSEC_PER_MSEC),dispatch_get_main_queue(),^{runStep();});
}

void BrowsyRunNativeTests(int count,const char **args) {
    for(int i=1;i<count;i++){
        NSString *arg=@(args[i]);
        if (![arg hasPrefix:@"--user-data-dir="]) continue;
        NSString *root=[arg substringFromIndex:@"--user-data-dir=".length];
        result=[root stringByAppendingPathComponent:@"test-result"];
        exportFile=[NSURL fileURLWithPath:[root stringByAppendingPathComponent:@"Arc Data Export.md"]];
        NSInteger phase=[[NSString stringWithContentsOfFile:[root stringByAppendingPathComponent:@"test-restart"]
            encoding:NSUTF8StringEncoding error:NULL] integerValue];
        if (phase) step=phase==1 ? 22 : 36;
        url=[NSString stringWithContentsOfFile:[root stringByAppendingPathComponent:@"test-url"]
            encoding:NSUTF8StringEncoding error:NULL];
        logText=[NSMutableString string];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW,650*NSEC_PER_MSEC),dispatch_get_main_queue(),^{runStep();});
        break;
    }
}
