// Camilla Studio - macOS launcher for the LaunchAgent (built by scripts/install-autostart.sh).
//
// CoreAudio capture, even from a virtual device such as BlackHole, needs the Microphone permission.
// macOS asks for it on behalf of the process that launchd started. That used to be node, and the
// node from nodejs.org is signed with the hardened runtime without the audio-input entitlement:
// macOS denies it without asking and CamillaDSP records silence. This program sits in an app bundle
// with NSMicrophoneUsageDescription, so the question appears once, as "Camilla Studio".
//
// It runs the command in its arguments as a child (not exec: the process would become node again),
// passes the stop signals on and exits with the child's exit code (KeepAlive relies on it).
#include <errno.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

static volatile sig_atomic_t child = 0;

static void forward(int sig) {
  if (child > 0) kill((pid_t)child, sig);
}

int main(int argc, char **argv) {
  if (argc < 2) {
    fprintf(stderr, "usage: %s command [args...]\n", argv[0]);
    return 2;
  }
  // blocked until the child's pid is known, so that no signal gets lost
  sigset_t stop, before;
  sigemptyset(&stop);
  sigaddset(&stop, SIGTERM);
  sigaddset(&stop, SIGINT);
  sigaddset(&stop, SIGHUP);
  sigprocmask(SIG_BLOCK, &stop, &before);

  pid_t pid = fork();
  if (pid < 0) {
    perror("fork");
    return 1;
  }
  if (pid == 0) {
    sigprocmask(SIG_SETMASK, &before, NULL);
    execv(argv[1], argv + 1);
    fprintf(stderr, "%s: %s\n", argv[1], strerror(errno));
    _exit(127);
  }
  child = pid;
  struct sigaction sa;
  memset(&sa, 0, sizeof sa);
  sa.sa_handler = forward;
  sigaction(SIGTERM, &sa, NULL);
  sigaction(SIGINT, &sa, NULL);
  sigaction(SIGHUP, &sa, NULL);
  sigprocmask(SIG_SETMASK, &before, NULL);

  int status;
  while (waitpid(pid, &status, 0) < 0) {
    if (errno != EINTR) return 1;
  }
  return WIFEXITED(status) ? WEXITSTATUS(status) : 128 + WTERMSIG(status);
}
