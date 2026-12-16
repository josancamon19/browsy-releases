// Publish a whole, already verified bundle with one same-volume operation.
// An interrupted build must never leave a half-copied app at its final path.
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

int main(int argc, char **argv) {
    if (argc != 4) return 2;
    unsigned flags;
    if (!strcmp(argv[1], "replace")) {
        // publish.sh passes the directory it validated on standard input.
        struct stat original, current;
        if (fstat(STDIN_FILENO, &original) || lstat(argv[3], &current) ||
            !S_ISDIR(current.st_mode) || original.st_dev != current.st_dev ||
            original.st_ino != current.st_ino) {
            fputs("The destination changed during installation. Please retry.\n", stderr);
            return 1;
        }
        flags = RENAME_SWAP;
    } else if (!strcmp(argv[1], "create")) flags = RENAME_EXCL;
    else return 2;
    if (renamex_np(argv[2], argv[3], flags) != 0) {
        perror("Could not publish Browsy");
        return 1;
    }
    return 0;
}
