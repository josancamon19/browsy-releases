#import "Favicons.h"
#import <ImageIO/ImageIO.h>
#include <arpa/inet.h>
#include <fcntl.h>
#include <limits.h>
#include <sqlite3.h>
#include <stdlib.h>
#include <sys/stat.h>
#include <unistd.h>

// Chromium commits favicon updates after page load. Watch the local cache
// instead of polling, requesting site resources or waking closed bookmarks.
static NSString *userData;
static dispatch_queue_t reader;
static dispatch_source_t changes;
static NSHashTable<BrowsyFavicon *> *bindings;

static void observeCache(NSString *path) {
    if (changes) return;
    int fd=open(path.fileSystemRepresentation,O_EVTONLY|O_NOFOLLOW|O_CLOEXEC);
    if (fd<0) return;
    changes=dispatch_source_create(DISPATCH_SOURCE_TYPE_VNODE,fd,
        DISPATCH_VNODE_WRITE|DISPATCH_VNODE_DELETE|DISPATCH_VNODE_RENAME,reader);
    if (!changes) { close(fd); return; }
    dispatch_source_set_cancel_handler(changes,^{ close(fd); });
    dispatch_source_set_event_handler(changes,^{
        if (dispatch_source_get_data(changes)&(DISPATCH_VNODE_DELETE|DISPATCH_VNODE_RENAME)) {
            dispatch_source_cancel(changes);
            changes=nil;
        }
        dispatch_async(dispatch_get_main_queue(),^{ [BrowsyFavicon refresh]; });
    });
    dispatch_resume(changes);
}

// Color a transparent, single-ink logo so it doesn't vanish against the
// opposite appearance. Never flatten multicolor art or an opaque background.
static NSImage *decodedIcon(NSData *png) {
    if (png.length<24 || memcmp(png.bytes,"\x89PNG\r\n\x1a\n",8)) return nil;
    const uint8_t *header=png.bytes;
    uint32_t width,height;
    memcpy(&width,header+16,4);
    memcpy(&height,header+20,4);
    if (width!=height || ntohl(width)<8 || ntohl(width)>128) return nil;

    CGImageSourceRef source=CGImageSourceCreateWithData((__bridge CFDataRef)png,NULL);
    if (!source) return nil;
    NSDictionary *options=@{(__bridge NSString *)kCGImageSourceShouldCacheImmediately:@YES};
    CGImageRef image=CGImageSourceCreateImageAtIndex(source,0,(__bridge CFDictionaryRef)options);
    CFRelease(source);
    if (!image) return nil;
    NSImage *icon=[[NSImage alloc] initWithCGImage:image size:NSZeroSize];
    uint8_t rgba[16*16][4]={0};
    CGColorSpaceRef space=CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    CGContextRef canvas=CGBitmapContextCreate(rgba,16,16,8,64,space,kCGImageAlphaPremultipliedLast|kCGBitmapByteOrder32Big);
    CGColorSpaceRelease(space);
    if (canvas) {
        CGContextDrawImage(canvas,CGRectMake(0,0,16,16),image);
        CGContextRelease(canvas);
        int clear=0,visible=0,low=255,high=0;
        for (int i=0;i<16*16;i++) {
            const uint8_t *pixel=rgba[i];
            if (pixel[3]<32) clear++;
            if (pixel[3]<128) continue;
            visible++;
            for (int c=0;c<3;c++) {
                int channel=pixel[c]*255/pixel[3];
                low=MIN(low,channel);
                high=MAX(high,channel);
            }
        }
        if (visible<4) icon=nil;
        else icon.template=clear>=32 && high-low<35;
    }
    CGImageRelease(image);
    return icon;
}

// Read only small PNGs for the requested page URLs. A missing, busy or
// incompatible cache simply leaves the immediately available local artwork.
static NSDictionary *readIcons(NSSet<NSString *> *pages) {
    // SQLite rejects symbolic links in any path component. Resolve the
    // launcher's temporary /var alias, but never follow links inside it.
    char canonical[PATH_MAX];
    if (!realpath(userData.fileSystemRepresentation,canonical)) return nil;
    NSString *root=@(canonical);
    // The native tab interface doesn't identify numbered Chromium profiles.
    // Never show one profile's icons in another profile's window.
    NSArray *entries=[NSFileManager.defaultManager contentsOfDirectoryAtPath:root error:nil];
    if (![entries containsObject:@"Default"]) return nil;
    for (NSString *entry in entries) if ([entry hasPrefix:@"Profile "]) return nil;
    NSString *path=[root stringByAppendingPathComponent:@"Default/Favicons"];
    struct stat st;
    if (lstat(path.fileSystemRepresentation,&st) || !S_ISREG(st.st_mode)) return nil;
    sqlite3 *db=NULL;
    int flags=SQLITE_OPEN_READONLY|SQLITE_OPEN_NOFOLLOW|SQLITE_OPEN_PRIVATECACHE;
    if (sqlite3_open_v2(path.fileSystemRepresentation,&db,flags,NULL)!=SQLITE_OK) {
        sqlite3_close(db);
        return nil;
    }
    observeCache(path);
    sqlite3_db_config(db,SQLITE_DBCONFIG_TRUSTED_SCHEMA,0,NULL);
    sqlite3_limit(db,SQLITE_LIMIT_LENGTH,256*1024);
    const char *sql="SELECT b.image_data FROM icon_mapping m JOIN favicon_bitmaps b ON b.icon_id=m.icon_id "
        "WHERE m.page_url=? AND b.width BETWEEN 8 AND 128 AND b.height=b.width "
        "AND length(b.image_data) BETWEEN 24 AND 131072 "
        "ORDER BY b.width>=32 DESC,abs(b.width-32),b.last_updated DESC LIMIT 1";
    NSMutableDictionary *data=[NSMutableDictionary dictionary];
    sqlite3_stmt *query=NULL;
    if (sqlite3_prepare_v2(db,sql,-1,&query,NULL)==SQLITE_OK) {
        for (NSString *page in pages) {
            sqlite3_bind_text(query,1,page.UTF8String,-1,SQLITE_TRANSIENT);
            if (sqlite3_step(query)==SQLITE_ROW) {
                const void *bytes=sqlite3_column_blob(query,0);
                int length=sqlite3_column_bytes(query,0);
                if (bytes && length>=24)
                    data[page]=[NSData dataWithBytes:bytes length:length];
            }
            sqlite3_reset(query);
        }
    }
    sqlite3_finalize(query);
    sqlite3_close(db);

    // Finish database reads before decoding. Share repeated artwork by
    // content, without keeping the URLs of scrolled-away or closed pages.
    static NSCache<NSData *,NSImage *> *decoded;
    if (!decoded) {
        decoded=[NSCache new];
        decoded.countLimit=128;
        decoded.totalCostLimit=2*1024*1024;
    }
    NSMutableDictionary *images=[NSMutableDictionary dictionary];
    for (NSString *page in data) {
        NSData *png=data[page];
        NSImage *icon=[decoded objectForKey:png];
        if (!icon) {
            icon=decodedIcon(png);
            if (icon) [decoded setObject:icon forKey:png cost:png.length+icon.size.width*icon.size.height*4];
        }
        if (icon) images[page]=icon;
    }
    return images;
}

@interface BrowsyFavicon ()
@property(nonatomic,weak) NSView *view;
@property(nonatomic,copy) NSString *page;
@end

@implementation BrowsyFavicon
+ (void)useUserDataDirectory:(NSString *)directory {
    userData=[directory copy];
    reader=dispatch_queue_create("com.browsy.favicons",DISPATCH_QUEUE_SERIAL);
    bindings=[NSHashTable weakObjectsHashTable];
}

- (instancetype)initWithURL:(NSString *)address view:(NSView *)view {
    if (!userData || address.length>16384 ||
        (![address hasPrefix:@"http://"] && ![address hasPrefix:@"https://"])) return nil;
    if ((self=[super init])) {
        _view=view;
        _page=[address copy];
        [bindings addObject:self];
        [BrowsyFavicon refresh];
    }
    return self;
}

- (void)displayImage:(NSImage *)image {
    if (_image==image) return;
    _image=image;
    _view.needsDisplay=YES;
}

// Only the realized rows own their bindings. Debounce a whole window of
// restores or a burst of writes into one query batch off the drawing thread.
+ (void)refresh {
    static BOOL scheduled,reading,again;
    if (!reader || scheduled) return;
    if (reading) { again=YES; return; }
    scheduled=YES;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,150*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
        scheduled=NO;
        NSMutableSet *pages=[NSMutableSet set];
        for (BrowsyFavicon *binding in bindings)
            if (binding.view.window && !binding.view.isHiddenOrHasHiddenAncestor) [pages addObject:binding.page];
        if (!pages.count) return;
        reading=YES;
        dispatch_async(reader,^{ @autoreleasepool {
            NSDictionary *images=readIcons(pages);
            dispatch_async(dispatch_get_main_queue(),^{
                for (BrowsyFavicon *binding in bindings)
                    if ([pages containsObject:binding.page]) [binding displayImage:images[binding.page]];
                reading=NO;
                if (again) { again=NO; [BrowsyFavicon refresh]; }
            });
        }});
    });
}
@end
