#import "Import.h"
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

static const NSUInteger jsonLimit=16*1024*1024, exportLimit=4*1024*1024;

#if defined(BROWSY_BACKGROUND) && defined(BROWSY_ARC_FIXTURE)
extern NSURL *BrowsyLocalSource(BOOL chrome);
#else
static NSURL *BrowsyLocalSource(BOOL chrome) {
#ifdef BROWSY_BACKGROUND
    return nil;
#else
#ifdef BROWSY_ARC_FIXTURE
    // The desktop fixture replaces only the home directory. Use the real
    // directory names, metadata checks and file opens beneath it.
    extern NSURL *BrowsyImportTestHome(void);
    NSURL *home=BrowsyImportTestHome();
#else
    NSURL *home=[NSURL fileURLWithPath:NSHomeDirectory() isDirectory:YES];
#endif
    return [home URLByAppendingPathComponent:chrome?@"Library/Application Support/Google/Chrome"
                                                   :@"Library/Application Support/Arc/StorableSidebar.json"
                                 isDirectory:chrome];
#endif
}
#endif

static int openSourceDirectory(NSURL *directory) {
    if (!directory.isFileURL) return -1;
    return open(directory.fileSystemRepresentation,O_RDONLY|O_DIRECTORY|O_CLOEXEC|O_NOFOLLOW_ANY);
}

static BOOL regularFile(int directory, const char *name, BOOL *failed) {
    struct stat info;
    if (!fstatat(directory,name,&info,AT_SYMLINK_NOFOLLOW)) return S_ISREG(info.st_mode);
    if (failed && errno!=ENOENT) *failed=YES;
    return NO;
}

static BOOL profileName(const char *name) {
    if (strlen(name)>64) return NO;
    if (!strcmp(name,"Default")) return YES;
    if (strncmp(name,"Profile ",8) || !name[8]) return NO;
    return name[8+strspn(name+8,"0123456789")]=='\0';
}

typedef NS_OPTIONS(NSUInteger, BookmarkFiles) {
    LocalBookmarks = 1 << 0,
    AccountBookmarks = 1 << 1,
    EncryptedBookmarks = 1 << 2,
    UnavailableBookmarks = 1 << 3,
};

// An encrypted store can coexist with a plain one. Never open encrypted
// data or offer a partial preview of just the plain file.
static BookmarkFiles bookmarkFiles(int profile) {
    BOOL failed=NO;
    if (regularFile(profile,"EncryptedBookmarks2",&failed) ||
        regularFile(profile,"EncryptedAccountBookmarks2",&failed)) return EncryptedBookmarks;
    BookmarkFiles files=0;
    if (regularFile(profile,"Bookmarks",&failed)) files|=LocalBookmarks;
    if (regularFile(profile,"AccountBookmarks",&failed)) files|=AccountBookmarks;
    return failed?UnavailableBookmarks:files;
}

// Take ownership of the directory. Bound both the enumeration and the
// number of candidate profiles. Never present a partial list as all of Arc.
static NSDictionary<NSString *,NSNumber *> *bookmarkProfiles(int directory, BOOL requireAll, BOOL *encrypted) {
    if (directory<0) return errno==ENOENT?@{}:nil;
    DIR *entries=fdopendir(directory);
    if (!entries) {close(directory);return nil;}
    NSMutableDictionary *profiles=[NSMutableDictionary new];
    NSUInteger scanned=0, candidates=0;
    for (;;) {
        errno=0;
        struct dirent *entry=readdir(entries);
        if (!entry) {
            if (errno) profiles=nil;
            break;
        }
        if (++scanned>2048) {profiles=nil;break;}
        if (!profileName(entry->d_name)) continue;
        if (++candidates>256) {profiles=nil;break;}
        int profile=openat(dirfd(entries),entry->d_name,O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC);
        if (profile<0 && (errno==ENOENT || errno==ENOTDIR || errno==ELOOP)) continue;
        BookmarkFiles files=profile<0?UnavailableBookmarks:bookmarkFiles(profile);
        if (profile>=0) close(profile);
        if (requireAll && files==UnavailableBookmarks) {
            // Keep checking for a protected store so we can offer HTML export.
            profiles=nil;
            continue;
        }
        if (requireAll && files==EncryptedBookmarks) {
            if (encrypted) *encrypted=YES;
            profiles=nil;
            break;
        }
        if (files && files!=UnavailableBookmarks) profiles[@(entry->d_name)]=@(files);
    }
    closedir(entries);
    return [profiles copy];
}

static NSDictionary<NSString *,NSNumber *> *arcProfiles(int arc, BOOL *encrypted) {
    return bookmarkProfiles(openat(arc,"User Data",O_RDONLY|O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC),YES,encrypted);
}

// Take ownership of the Arc directory. Keep metadata, never file contents.
// The fixed-width UTC round trip rejects impossible dates and loose spellings
// without letting the user's time zone or calendar affect the filenames.
static NSDictionary<NSString *,NSValue *> *sidebarBackups(int arc, struct stat *root) {
    DIR *entries=fdopendir(arc);
    if (!entries) {close(arc);return nil;}
    if (fstat(dirfd(entries),root)) {closedir(entries);return nil;}
    NSDateFormatter *format=[NSDateFormatter new];
    format.locale=[NSLocale localeWithLocaleIdentifier:@"en_US_POSIX"];
    format.timeZone=[NSTimeZone timeZoneForSecondsFromGMT:0];
    format.dateFormat=@"'StorableSidebar.'yyyy-MM-dd-HH-mm-ss-SSS";
    NSMutableDictionary *files=[NSMutableDictionary new];
    NSUInteger scanned=0,candidates=0;
    for (;;) {
        errno=0;
        struct dirent *entry=readdir(entries);
        if (!entry) {
            if (errno) files=nil;
            break;
        }
        if (++scanned>2048) {files=nil;break;}
        if (entry->d_namlen!=sizeof("StorableSidebar.0000-00-00-00-00-00-000.json")-1) continue;
        NSString *name=@(entry->d_name);
        if (![name hasPrefix:@"StorableSidebar."] || !([name hasSuffix:@".json"] || [name hasSuffix:@".JSON"])) continue;
        if (++candidates>256) {files=nil;break;}
        NSString *stem=name.stringByDeletingPathExtension;
        NSDate *date=[format dateFromString:stem];
        if (!date || ![[format stringFromDate:date] isEqual:stem]) continue;
        struct stat info;
        if (!fstatat(dirfd(entries),entry->d_name,&info,AT_SYMLINK_NOFOLLOW) && S_ISREG(info.st_mode))
            files[name]=[NSValue valueWithBytes:&info objCType:@encode(struct stat)];
    }
    closedir(entries);
    return [files copy];
}

static BOOL sameTime(struct timespec a, struct timespec b) {
    return a.tv_sec==b.tv_sec && a.tv_nsec==b.tv_nsec;
}

static BOOL sameFile(const struct stat *a, const struct stat *b) {
    return a->st_dev==b->st_dev && a->st_ino==b->st_ino;
}

static BOOL sameVersion(const struct stat *a, const struct stat *b) {
    return sameFile(a,b) && a->st_size==b->st_size && sameTime(a->st_mtimespec,b->st_mtimespec) &&
        sameTime(a->st_ctimespec,b->st_ctimespec);
}

// Read through the descriptor we checked. A growing file cannot exceed
// the budget, and an in-place rewrite during the read invalidates the result.
static NSString *readExport(int directory, const char *path, NSUInteger *available, const struct stat *expected) {
    int nofollow=directory==AT_FDCWD?O_NOFOLLOW:O_NOFOLLOW_ANY;
    int fd=openat(directory,path,O_RDONLY|nofollow|O_NONBLOCK|O_CLOEXEC);
    if (fd<0) return nil;
    struct stat before, after;
    if (fstat(fd,&before) || !S_ISREG(before.st_mode) || before.st_size<=0 ||
        (uint64_t)before.st_size>*available || (expected && !sameVersion(expected,&before))) {
        close(fd);
        return nil;
    }
    NSFileHandle *file=[[NSFileHandle alloc] initWithFileDescriptor:fd closeOnDealloc:YES];
    NSData *data=[file readDataUpToLength:before.st_size+1 error:nil];
    BOOL stable=!fstat(fd,&after) && sameVersion(&before,&after);
    [file closeAndReturnError:nil];
    if (!stable || data.length!=(NSUInteger)before.st_size) return nil;
    *available-=data.length;
    return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

// Check the same profile before and after the snapshot. Never silently
// downgrade a pair of stores to a single file if one disappears.
static NSArray<NSString *> *readBookmarks(int root, NSString *path, BookmarkFiles expected,
                                         NSUInteger *available, BOOL *encrypted) {
    if (expected==EncryptedBookmarks) {
        if (encrypted) *encrypted=YES;
        return nil;
    }
    if (!(expected & (LocalBookmarks|AccountBookmarks))) return nil;
    int profile=openat(root,path.fileSystemRepresentation,O_RDONLY|O_DIRECTORY|O_NOFOLLOW_ANY|O_CLOEXEC);
    if (profile<0) return nil;
    BookmarkFiles files=bookmarkFiles(profile);
    NSString *local=nil, *account=nil;
    if (files==expected) {
        if (files & LocalBookmarks) local=readExport(profile,"Bookmarks",available,NULL);
        if (files & AccountBookmarks) account=readExport(profile,"AccountBookmarks",available,NULL);
        files=bookmarkFiles(profile);
    }
    close(profile);
    if (encrypted && files==EncryptedBookmarks) *encrypted=YES;
    if (files!=expected || ((files & LocalBookmarks) && !local.length) ||
        ((files & AccountBookmarks) && !account.length)) return nil;
    return local && account ? @[local,account] : @[local ?: account];
}

@implementation BrowsyImportSources {
    NSURL *_arcSource, *_chromeRoot;
    NSDictionary<NSString *,NSNumber *> *_arcFiles, *_chromeFiles;
    NSDictionary<NSString *,NSValue *> *_backupFiles;
    struct stat _arcRoot;
}

+ (instancetype)discover {
    return [self discoverSources:BrowsyImportAll];
}

+ (instancetype)discoverSources:(BrowsyImportOptions)options {
    return [[self alloc] initWithOptions:options];
}

- (instancetype)initWithOptions:(BrowsyImportOptions)options {
    self=[super init];
    if (!self) return nil;
    _options=options;
    _arcFiles=@{};
    if (options & BrowsyImportArcSidebar) {
        _arcSource=BrowsyLocalSource(NO);
        int arc=openSourceDirectory(_arcSource.URLByDeletingLastPathComponent);
        if (arc>=0) {
            _hasArc=regularFile(arc,_arcSource.lastPathComponent.fileSystemRepresentation,NULL);
            if (_hasArc && (options & BrowsyImportArcBookmarks)) _arcFiles=arcProfiles(arc,&_arcBookmarksEncrypted);
            _backupFiles=sidebarBackups(arc,&_arcRoot);
        }
    }
    _arcBackups=[_backupFiles.allKeys sortedArrayUsingComparator:^NSComparisonResult(NSString *a,NSString *b) {
        return [b compare:a options:NSLiteralSearch];
    }] ?: @[];
    if (options & BrowsyImportChromeBookmarks) {
        _chromeRoot=BrowsyLocalSource(YES);
        _chromeFiles=bookmarkProfiles(openSourceDirectory(_chromeRoot),NO,NULL);
    }
    _chromeProfiles=[_chromeFiles.allKeys sortedArrayUsingSelector:@selector(localizedStandardCompare:)] ?: @[];
    return self;
}

- (BOOL)hasArcBookmarks { return _arcFiles.count>0; }
- (BOOL)arcBookmarksUnavailable { return !_arcFiles; }
- (BOOL)needsExportForChromeProfile:(NSString *)name {
    return name && _chromeFiles[name].unsignedIntegerValue==EncryptedBookmarks;
}

- (NSDictionary *)previewRequestForArcBackup:(NSString *)name error:(NSString **)error {
    if (error) *error=nil;
    NSUInteger index=name?[_arcBackups indexOfObject:name]:NSNotFound;
    if (index!=NSNotFound) {
        NSString *selected=_arcBackups[index];
        int arc=openSourceDirectory(_arcSource.URLByDeletingLastPathComponent);
        if (arc>=0) {
            struct stat root,expected;
            [_backupFiles[selected] getValue:&expected size:sizeof(expected)];
            NSUInteger available=jsonLimit;
            NSString *text=nil;
            if (!fstat(arc,&root) && sameFile(&root,&_arcRoot))
                text=readExport(arc,selected.fileSystemRepresentation,&available,&expected);
            close(arc);
            if (text.length) return @{@"op":@"import_arc_sidebar",@"json":text,@"preview":@YES};
        }
    }
    if (error) *error=@"Couldn’t read this Arc backup. Review Arc again or choose a backup of up to 16 MB.";
    return nil;
}

- (NSDictionary *)previewRequestForChromeProfile:(NSString *)profile includeArcBookmarks:(BOOL)include
                                          error:(NSString **)error {
    if (error) *error=nil;
    NSUInteger available=jsonLimit;
    if (profile) {
        NSUInteger index=[_chromeProfiles indexOfObject:profile];
        NSArray<NSString *> *stores=nil;
        BOOL encrypted=NO;
        if (index!=NSNotFound) {
            int chrome=openSourceDirectory(_chromeRoot);
            if (chrome>=0) {
                NSString *name=_chromeProfiles[index];
                stores=readBookmarks(chrome,name,_chromeFiles[name].unsignedIntegerValue,&available,&encrypted);
                close(chrome);
            }
        }
        if (stores.count) {
            NSMutableDictionary *request=[@{@"op":@"import_chrome_bookmarks",@"profile":profile,
                @"json":stores[0],@"preview":@YES} mutableCopy];
            if (stores.count==2) request[@"account"]=stores[1];
            return [request copy];
        }
        if (error) *error=encrypted?
            @"This Chrome profile has encrypted bookmarks. In Chrome’s Bookmark Manager, choose ⋮ → Export bookmarks, then select the HTML file in Browsy.":
            @"Couldn’t read this Chrome profile’s bookmarks. Review the profile again or choose an HTML export.";
        return nil;
    }

    if (include && !_arcFiles) {
        if (error) *error=_arcBookmarksEncrypted?
            @"Arc has encrypted bookmarks. Choose an HTML export to import bookmarks separately.":
            @"Couldn’t check all Arc bookmarks. Turn off Include bookmarks to import just the sidebar.";
        return nil;
    }
    int arc=_hasArc?openSourceDirectory(_arcSource.URLByDeletingLastPathComponent):-1;
    NSString *sidebar=arc<0?nil:readExport(arc,_arcSource.lastPathComponent.fileSystemRepresentation,&available,NULL);
    if (!sidebar.length) {
        if (arc>=0) close(arc);
        if (error) *error=@"Couldn’t read Arc’s sidebar. Choose a sidebar backup of up to 16 MB or a Markdown export.";
        return nil;
    }
    if (!include) {
        close(arc);
        return @{@"op":@"import_arc_sidebar",@"json":sidebar,@"preview":@YES};
    }
    // Recheck every profile before opening any plain store. A protected
    // store may have appeared in a different profile since discovery.
    BOOL changed=![arcProfiles(arc,NULL) isEqual:_arcFiles];
    NSArray *profiles=changed?nil:[_arcFiles.allKeys sortedArrayUsingSelector:@selector(localizedStandardCompare:)];
    NSMutableArray *stores=[NSMutableArray new];
    available=jsonLimit;
    for (NSString *name in profiles) {
        NSString *path=[@"User Data/" stringByAppendingString:name];
        NSArray *files=readBookmarks(arc,path,_arcFiles[name].unsignedIntegerValue,&available,NULL);
        if (!files) {stores=nil;break;}
        for (NSString *text in files) [stores addObject:@[name,text]];
    }
    // An added profile would otherwise go unnoticed by the per-file checks.
    changed=changed || (stores && ![arcProfiles(arc,NULL) isEqual:_arcFiles]);
    close(arc);
    if (changed) {
        if (error) *error=@"Arc’s bookmark profiles changed. Review Arc again to include them all.";
        return nil;
    }
    if (!stores) {
        if (error) *error=@"Couldn’t read Arc’s bookmarks. Turn off Include bookmarks to import just the sidebar.";
        return nil;
    }
    return @{@"op":@"import_arc_sidebar",@"json":sidebar,@"bookmarks":[stores copy],@"preview":@YES};
}

+ (NSURL *)arcDirectory {
    NSURL *directory=BrowsyLocalSource(NO).URLByDeletingLastPathComponent;
    int arc=openSourceDirectory(directory);
    if (arc<0) return nil;
    close(arc);
    return directory;
}

+ (NSDictionary *)previewRequestForExport:(NSURL *)file chrome:(BOOL)chrome error:(NSString **)error {
    if (error) *error=nil;
#if defined(BROWSY_BACKGROUND) && !defined(BROWSY_ARC_FIXTURE)
    return nil;
#endif
    NSString *extension=file.pathExtension.lowercaseString;
    BOOL json=!chrome && [extension isEqual:@"json"];
    NSUInteger available=json?jsonLimit:exportLimit;
    NSString *text=file.isFileURL?readExport(AT_FDCWD,file.fileSystemRepresentation,&available,NULL):nil;
    if (!text.length) {
        if (error) *error=json?@"Choose a readable sidebar or bookmarks file of up to 16 MB."
                              :@"Choose a readable UTF-8 export of up to 4 MB.";
        return nil;
    }
    if (chrome) return @{@"op":@"import_chrome",@"html":text,@"preview":@YES};
    if (json) return @{@"op":@"import_arc_sidebar",@"json":text,@"preview":@YES};
    if ([extension isEqual:@"html"] || [extension isEqual:@"htm"])
        return @{@"op":@"import_arc_bookmarks",@"html":text,@"preview":@YES};
    return @{@"op":@"import_arc",@"markdown":text,@"preview":@YES};
}
@end
