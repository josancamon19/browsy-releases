// Publish a whole, already verified bundle with one same-volume operation.
// An interrupted build must never leave a half-copied app at its final path.
#include <stdio.h>
#include <string.h>

int main(int argc, char **argv) {
    if (argc != 4) return 2;
    unsigned flags;
    if (!strcmp(argv[1], "replace")) flags = RENAME_SWAP;
    else if (!strcmp(argv[1], "create")) flags = RENAME_EXCL;
    else return 2;
    if (renamex_np(argv[2], argv[3], flags) != 0) {
        perror("Could not publish Browsy");
        return 1;
    }
    return 0;
}
