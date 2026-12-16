#if !defined(BROWSY_ARC_FIXTURE) || !defined(BROWSY_BACKGROUND)
#error Only used by generated background fixtures
#endif
#import <Foundation/Foundation.h>
#include <limits.h>
#include <stdlib.h>

// NSURL normalizes /private/var back to /var. Use realpath just for the
// newly created private test root, never for any files under review.
static NSURL *fixtureRoot(NSURL *root) {
    char path[PATH_MAX];
    if (!root.isFileURL || !realpath(root.fileSystemRepresentation,path)) abort();
    return [NSURL fileURLWithFileSystemRepresentation:path isDirectory:YES relativeToURL:nil];
}
