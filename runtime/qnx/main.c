/*
 * TICKGUARD - one executable, several roles.
 *
 *   tickguard                 run the supervisor (starts every role as its own process)
 *   tickguard <role>          run a single role in the foreground (debugging)
 *                             roles: governor sensor planner actuator recorder gateway hog
 *   tickguard verify <file>   verify a hash-chained incident log
 *   tickguard version
 */
#include "tg_ipc.h"

static const char *self_path(const char *argv0)
{
    static char buf[256];
#ifdef __QNX__
    FILE *f = fopen("/proc/self/exefile", "r");     /* QNX: absolute path of the running executable */
    if (f) {
        if (fgets(buf, sizeof buf, f)) {
            size_t n = strlen(buf);
            while (n && (buf[n - 1] == '\n' || buf[n - 1] == '\r')) buf[--n] = '\0';
            fclose(f);
            if (n) return buf;
        } else {
            fclose(f);
        }
    }
#endif
    return argv0;
}

static void usage(void)
{
    fprintf(stderr,
        "usage: tickguard [supervisor]\n"
        "       tickguard <governor|sensor|planner|actuator|recorder|gateway|hog>\n"
        "       tickguard verify <incident-log.jsonl>\n"
        "       tickguard version\n");
}

int main(int argc, char **argv)
{
    const char *role = (argc > 1) ? argv[1] : "supervisor";

    if (strcmp(role, "supervisor") == 0) return tg_supervisor_main(self_path(argv[0]));
    if (strcmp(role, "governor") == 0)   return tg_governor_main();
    if (strcmp(role, "sensor") == 0)     return tg_sensor_main();
    if (strcmp(role, "planner") == 0)    return tg_planner_main();
    if (strcmp(role, "actuator") == 0)   return tg_actuator_main();
    if (strcmp(role, "recorder") == 0)   return tg_recorder_main();
    if (strcmp(role, "gateway") == 0)    return tg_gateway_main();
    if (strcmp(role, "hog") == 0)        return tg_hog_main();
    if (strcmp(role, "verify") == 0) {
        if (argc < 3) { usage(); return 1; }
        return tg_verify_main(argv[2]);
    }
    if (strcmp(role, "version") == 0) {
        printf("tickguard 1.0 (protocol 1)\n");
        return 0;
    }
    usage();
    return 1;
}
