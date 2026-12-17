#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

typedef NS_OPTIONS(NSUInteger, BrowsyImportOptions) {
    BrowsyImportArcSidebar = 1 << 0,
    BrowsyImportArcBookmarks = 1 << 1,
    BrowsyImportChromeBookmarks = 1 << 2,
    BrowsyImportArc = BrowsyImportArcSidebar | BrowsyImportArcBookmarks,
    BrowsyImportAll = BrowsyImportArc | BrowsyImportChromeBookmarks,
};

// Discovery checks local file metadata only. Both discovery and snapshot
// reads can run off the main thread. The caller handles review and saving.
@interface BrowsyImportSources : NSObject
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
+ (instancetype)discover;
@property(nonatomic,readonly) BrowsyImportOptions options;
// Current sidebar and dated backups are independent choices.
@property(nonatomic,readonly) BOOL hasArc;
@property(nonatomic,readonly) NSArray<NSString *> *arcBackups;
@property(nonatomic,readonly) NSArray<NSString *> *chromeProfiles;
@property(nonatomic,readonly) BOOL hasArcBookmarks;
// Some Arc profiles could not be checked or use encrypted bookmarks.
// The sidebar can still be reviewed with includeArcBookmarks:NO.
@property(nonatomic,readonly) BOOL arcBookmarksUnavailable;
@property(nonatomic,readonly) BOOL arcBookmarksEncrypted;
- (BOOL)needsExportForChromeProfile:(NSString *)name;

// A nil profile selects Arc. Keep this immutable snapshot through review.
- (nullable NSDictionary *)previewRequestForChromeProfile:(nullable NSString *)profile
                                     includeArcBookmarks:(BOOL)include
                                                   error:(NSString * _Nullable * _Nullable)error;
// A backup is always sidebar-only. Never substitute the current sidebar.
- (nullable NSDictionary *)previewRequestForArcBackup:(NSString *)name
                                                error:(NSString * _Nullable * _Nullable)error;

// The File menu can limit discovery to the user's selection, or read an
// explicit export without looking for any neighboring profiles.
+ (instancetype)discoverSources:(BrowsyImportOptions)options;
+ (nullable NSURL *)arcDirectory;
+ (nullable NSDictionary *)previewRequestForExport:(NSURL *)file
                                            chrome:(BOOL)chrome
                                             error:(NSString * _Nullable * _Nullable)error;
@end

NS_ASSUME_NONNULL_END
