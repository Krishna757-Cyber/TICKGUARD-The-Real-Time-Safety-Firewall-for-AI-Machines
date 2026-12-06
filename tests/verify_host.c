/* Host build of `tickguard verify` - for checking logs produced by the host-sim. */
#include "../runtime/qnx/tg_ipc.h"
int main(int argc, char **argv) { return (argc > 1) ? tg_verify_main(argv[1]) : 1; }
