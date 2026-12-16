// Ask the kernel for the physical footprint of each Browsy process. This only
// reads counters. Resident size alone includes shared frameworks in every helper.
#include <libproc.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/resource.h>

int main(int argc, char **argv) {
    for (int i = 1; i < argc; ++i) {
        int pid = atoi(argv[i]);
        struct rusage_info_v2 sample = {0};
        if (pid <= 0 || proc_pid_rusage(pid, RUSAGE_INFO_V2, (rusage_info_t *)&sample) != 0)
            continue; // A short-lived renderer may have exited between samples.
        printf("%d %llu\n", pid, sample.ri_phys_footprint);
    }
    return 0;
}
