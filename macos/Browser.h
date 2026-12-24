#import <Cocoa/Cocoa.h>

// These are the framework's in-process Mac window and tab objects. No Apple
// events, Accessibility permission or debugging port are needed to use them.
@protocol BrowsyTab <NSObject>
@property(readonly) NSString *uniqueID;
@property(readonly) NSString *title;
@property(readonly) NSNumber *loading;
@property(copy) NSString *URL;
@end

@protocol BrowsyWindow <NSObject>
@property(readonly) NSWindow *nativeHandle;
@property(readonly) NSString *uniqueID;
@property(readonly) NSString *mode;
@property(copy) NSString *givenName;
@property(copy) NSNumber *activeTabIndex;
@property(readonly) NSArray<id<BrowsyTab>> *tabs;
@property(strong) id<BrowsyTab> activeTab;
- (void)insertInTabs:(id<BrowsyTab>)tab;
- (void)removeFromTabsAtIndex:(int)index;
@end

@interface NSApplication (BrowsyIntegration)
- (NSArray<id<BrowsyWindow>> *)appleScriptWindows;
@end

@interface BrowsyRail : NSView
@property(nonatomic) NSNumber *windowID;
@property(nonatomic,readonly) NSNumber *revision;
@property(nonatomic,readonly) NSDictionary *view;
@property(nonatomic) BOOL agent;
- (void)fitFrame:(NSRect)frame pageWidth:(CGFloat)width;
- (void)showSavedIndex:(NSUInteger)index;
- (void)updateWindows:(NSArray<NSDictionary *> *)windows;
- (void)update:(NSDictionary *)view windows:(NSArray<NSDictionary *> *)windows;
@end

void BrowsyInstall(void *model, BOOL agent);
BOOL BrowsyIsDesktopSession(void);
NSDictionary *BrowsyRequest(NSDictionary *command);
void BrowsyRefresh(void);
void BrowsyEdit(NSDictionary *command);
id<BrowsyWindow> BrowsyFindWindow(NSNumber *windowID);
id<BrowsyTab> BrowsyFindTab(id<BrowsyWindow> window, NSNumber *tabID);
NSNumber *BrowsyResolveTab(id<BrowsyWindow> window, BrowsyRail *rail, NSDictionary *row);
id<BrowsyTab> BrowsyOpen(NSNumber *windowID, NSString *address);
void BrowsyShowPage(NSNumber *windowID, NSString *address);
void BrowsySelectTab(id<BrowsyWindow> window, id<BrowsyTab> tab);
BOOL BrowsyHandleNumberKey(NSEvent *event);
BOOL BrowsySelectNumber(id<BrowsyWindow> win, NSArray<id<BrowsyTab>> *live, NSDictionary *view, NSUInteger digit);
void BrowsyClose(NSNumber *windowID, NSNumber *tabID);
BOOL BrowsyMoveTab(NSNumber *windowID, NSNumber *tabID, NSNumber *targetID, BOOL after);
void BrowsyShowWindow(NSNumber *windowID);
void BrowsyToggleSidebar(NSNumber *windowID);
void BrowsyNewWindow(void);
void BrowsyAlert(NSString *message);
NSString *BrowsyPrompt(NSString *title,NSString *placeholder,NSString *initial,NSString *button);
extern NSString *const BrowsyImportURL;
extern NSString *const BrowsySettingsURL;
NSNumber *BrowsyCurrentWindowID(void);
void BrowsyNewFolder(NSNumber *parent);
void BrowsySetupMenu(void);
NSString *BrowsyBuildID(void);
