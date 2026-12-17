#import "Browser.h"

// A fresh profile gets a single setup flow. Other startup panels can wait
// for a later session, even when the first launch handles an external link.
BOOL BrowsyIsFirstLaunch(void);
// The first launch only considers the regular window it created itself.
void BrowsyOfferWelcome(id<BrowsyWindow> window);
// Return NO for a debugging session. Its import command only opens the guide.
BOOL BrowsyShowImport(NSNumber *windowID);
void BrowsyImportFromBrowser(NSNumber *windowID, BOOL chrome);
BOOL BrowsyCanReadLocalSources(void);
void BrowsyRevealImport(NSNumber *windowID, NSNumber *folder);
NSURL *BrowsyChooseImportFile(BOOL chrome);

#if !defined(BROWSY_BACKGROUND) || defined(BROWSY_ARC_FIXTURE)
// AppKit owns the draft. Only review: runs off the main thread, with no
// live browser state. Letting it go without accept discards the whole edit.
@interface BrowsyImportDraft : NSObject
- (NSDictionary *)review:(NSDictionary *)request;
- (NSString *)accept;
@end

@class BrowsyImportSources;
@interface BrowsyWelcomePanel : NSPanel
- (instancetype)initWithSources:(BrowsyImportSources *)sources
                       windowID:(NSNumber *)windowID firstRun:(BOOL)firstRun;
@end
#if defined(BROWSY_BACKGROUND) && defined(BROWSY_ARC_FIXTURE)
BrowsyWelcomePanel *BrowsyOffscreenImport(void);
#endif
#endif
