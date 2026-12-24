// Run the disk installer's copy and verification code without a window,
// Launch Services, user profile access or a real Applications destination.
#define BROWSY_INSTALL_TEST 1
#import "../macos/Install.m"

#define CHECK(value) do { if (!(value)) { fprintf(stderr,"DMG install assertion failed on line %d\n",__LINE__); return 1; } } while(0)

int main(int argc, char **argv) {
    @autoreleasepool {
        CHECK(argc==3);
        NSFileManager *files=NSFileManager.defaultManager;
        NSURL *app=[NSURL fileURLWithPath:@(argv[1]) isDirectory:YES];
        NSURL *root=[NSURL fileURLWithPath:@(argv[2]) isDirectory:YES];
        CHECK([root.lastPathComponent hasPrefix:@"install-test."]);
        CHECK([root.path isEqual:NSHomeDirectory()]);
        CHECK([root.path isEqual:root.URLByResolvingSymlinksInPath.path]);
        NSURL *disk=app.URLByDeletingLastPathComponent;
        CHECK(!isInstaller(app,disk,NO));
        CHECK(!isInstaller(app,root,YES));
        CHECK(isInstaller(app,disk,YES));
        CHECK(!isInstaller([disk URLByAppendingPathComponent:@"Other.app"],disk,YES));
        NSData *expected=verifiedID(app);
        CHECK(expected.length>0);

        // Only mark empty, disposable files. No installed or executable
        // bundle is involved in either of these origin checks.
        NSURL *download=[root URLByAppendingPathComponent:@"download.txt"];
        NSURL *unmarked=[root URLByAppendingPathComponent:@"unmarked.txt"];
        CHECK([files createFileAtPath:download.path contents:nil attributes:nil]);
        CHECK([files createFileAtPath:unmarked.path contents:nil attributes:nil]);
        const char *marker="0081;00000000;BrowsyTest;";
        CHECK(!setxattr(download.fileSystemRepresentation,"com.apple.quarantine",
            marker,strlen(marker),0,XATTR_CREATE|XATTR_NOFOLLOW));
        CHECK(!retainedOrigin(download,unmarked));
        NSURL *marked=[root URLByAppendingPathComponent:@"copy.txt"];
        CHECK([files copyItemAtURL:download toURL:marked error:nil]);
        CHECK(retainedOrigin(download,marked));

        NSURL *destination=[root URLByAppendingPathComponent:@"Test Applications" isDirectory:YES];
        NSURL *copy=appIn(destination);
        CHECK(installCopy(app,destination,nil)!=nil);
        CHECK(!exists(destination));
        CHECK(installCopy(app,destination,[NSData data])!=nil);
        CHECK(!exists(copy) && [files contentsOfDirectoryAtPath:destination.path error:nil].count==0);
        NSError *error=installCopy(app,destination,expected);
        if (error) NSLog(@"Unexpected copy error: %@",error);
        CHECK(!error && [verifiedID(copy) isEqual:expected]);
        CHECK(installCopy(app,destination,expected)!=nil);
        CHECK([verifiedID(copy) isEqual:expected]);

        NSURL *alias=[root URLByAppendingPathComponent:@"Alias"];
        NSURL *other=[root URLByAppendingPathComponent:@"Other"];
        CHECK([files createDirectoryAtURL:other withIntermediateDirectories:NO attributes:nil error:nil]);
        CHECK([files createSymbolicLinkAtURL:alias withDestinationURL:other error:nil]);
        CHECK(installCopy(app,alias,expected)!=nil && !exists(appIn(other)));
        CHECK([files createSymbolicLinkAtPath:appIn(other).path withDestinationPath:@"missing" error:nil]);
        CHECK(installCopy(app,other,expected)!=nil);
        CHECK([[files destinationOfSymbolicLinkAtPath:appIn(other).path error:nil] isEqual:@"missing"]);

        // A changed resource must fail before publication, even if the
        // executable's identifier and hash still match the expected values.
        NSURL *file=[copy URLByAppendingPathComponent:@"Contents/Resources/Browsy/settings.html"];
        CHECK([@"changed" writeToURL:file atomically:YES encoding:NSUTF8StringEncoding error:nil]);
        CHECK(!verifiedID(copy));
        NSURL *clean=[root URLByAppendingPathComponent:@"Clean"];
        CHECK(installCopy(copy,clean,expected)!=nil);
        CHECK(!exists(appIn(clean)));
        CHECK([files contentsOfDirectoryAtPath:clean.path error:nil].count==0);
        CHECK([verifiedID(app) isEqual:expected]);
        puts("✓ Checked a fresh Mac install and download metadata, refused collisions, links and signature mismatches, and cleaned up after failure");
    }
}
