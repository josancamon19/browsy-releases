#import <Cocoa/Cocoa.h>

// One binding per visible link. Replacing it on navigation also discards any
// pending result for the previous page.
@interface BrowsyFavicon : NSObject
+ (void)useUserDataDirectory:(NSString *)directory;
+ (void)refresh;
- (instancetype)initWithURL:(NSString *)address view:(NSView *)view;
@property(nonatomic,readonly) NSImage *image;
@end
