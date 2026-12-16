#import <Cocoa/Cocoa.h>

typedef NS_ENUM(NSInteger, BrowsyMediaKind) {
    BrowsyCamera, BrowsyMicrophone, BrowsyScreen
};

typedef NS_ENUM(NSInteger, BrowsyMediaStatus) {
    BrowsyCanAsk, BrowsyBlocked, BrowsyRestricted, BrowsyAllowed
};

// Only the desktop supplies a live implementation. UI tests use a local
// substitute, with no privacy checks, prompts or System Settings access.
@protocol BrowsyMediaAccess <NSObject>
- (BrowsyMediaStatus)status:(BrowsyMediaKind)kind;
- (void)request:(BrowsyMediaKind)kind completion:(dispatch_block_t)completion;
- (void)countDevices:(BrowsyMediaKind)kind completion:(void (^)(NSUInteger count))completion;
- (BOOL)openSystemSettings:(NSURL *)url;
@end

@interface BrowsyMediaPanel : NSWindowController
- (instancetype)initWithAccess:(id<BrowsyMediaAccess>)access showPage:(void (^)(NSString *))showPage;
- (void)refresh;
@end

void BrowsyShowMediaPermissions(void (^showPage)(NSString *));
