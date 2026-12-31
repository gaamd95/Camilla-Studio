// Camilla Studio - lettore del volume di sistema su macOS (CoreAudio).
// Stesso protocollo di volumeReader.ps1 (Windows) e volumeReaderPulse.ts (Linux); lo compila e lo
// avvia server/services/macVolume.ts:
//   stdout: una riga JSON a ogni cambio di volume, mute o uscita predefinita, ripetuta ogni 5 s
//     {"scalar":0.42,"muted":false,"device":"BlackHole2ch_UID"}
//     {"scalar":null,"muted":null,"device":null,"error":"no_device"}
//   stdin: {"set":0.42} (scalare 0..1) e {"mute":true}. Termina quando stdin si chiude.
#include <AudioToolbox/AudioToolbox.h>
#include <CoreAudio/CoreAudio.h>
#include <dispatch/dispatch.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const AudioObjectPropertyAddress DEFAULT_OUTPUT = {kAudioHardwarePropertyDefaultOutputDevice, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain};
// il volume del cursore di macOS: vale anche per le schede con un volume per canale
static const AudioObjectPropertyAddress VOLUME = {kAudioHardwareServiceDeviceProperty_VirtualMainVolume, kAudioObjectPropertyScopeOutput, kAudioObjectPropertyElementMain};
static const AudioObjectPropertyAddress MUTE = {kAudioDevicePropertyMute, kAudioObjectPropertyScopeOutput, kAudioObjectPropertyElementMain};

static AudioObjectID device = kAudioObjectUnknown;
static AudioObjectPropertyListenerBlock onChange;
static char last[1024] = "";

static void print_last(void) {
  if (!last[0]) return;
  puts(last);
  fflush(stdout);
}

static void json_string(const char *in, char *out, size_t size) {
  size_t n = 0;
  for (; *in && n + 3 < size; in++) {
    if ((unsigned char)*in < 0x20) continue;
    if (*in == '"' || *in == '\\') out[n++] = '\\';
    out[n++] = *in;
  }
  out[n] = 0;
}

static void read_state(void) {
  char line[sizeof last];
  Float32 volume = 0;
  UInt32 size = sizeof volume;
  if (device == kAudioObjectUnknown || AudioObjectGetPropertyData(device, &VOLUME, 0, NULL, &size, &volume) != noErr) {
    snprintf(line, sizeof line, "{\"scalar\":null,\"muted\":null,\"device\":null,\"error\":\"no_device\"}");
  } else {
    UInt32 muted = 0;
    size = sizeof muted;
    if (AudioObjectGetPropertyData(device, &MUTE, 0, NULL, &size, &muted) != noErr) muted = 0;
    char uid[256] = "", safe[512];
    CFStringRef ref = NULL;
    AudioObjectPropertyAddress a = {kAudioDevicePropertyDeviceUID, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain};
    size = sizeof ref;
    if (AudioObjectGetPropertyData(device, &a, 0, NULL, &size, &ref) == noErr && ref) {
      CFStringGetCString(ref, uid, sizeof uid, kCFStringEncodingUTF8);
      CFRelease(ref);
    }
    json_string(uid, safe, sizeof safe);
    snprintf(line, sizeof line, "{\"scalar\":%.4f,\"muted\":%s,\"device\":\"%s\"}", fmin(1, fmax(0, volume)), muted ? "true" : "false", safe);
  }
  if (strcmp(line, last) == 0) return;
  strcpy(last, line);
  print_last();
}

static void follow_default_output(void) {
  AudioObjectID now = kAudioObjectUnknown;
  UInt32 size = sizeof now;
  if (AudioObjectGetPropertyData(kAudioObjectSystemObject, &DEFAULT_OUTPUT, 0, NULL, &size, &now) != noErr) now = kAudioObjectUnknown;
  if (now != device) {
    if (device != kAudioObjectUnknown) {
      AudioObjectRemovePropertyListenerBlock(device, &VOLUME, dispatch_get_main_queue(), onChange);
      AudioObjectRemovePropertyListenerBlock(device, &MUTE, dispatch_get_main_queue(), onChange);
    }
    device = now;
    if (device != kAudioObjectUnknown) {
      AudioObjectAddPropertyListenerBlock(device, &VOLUME, dispatch_get_main_queue(), onChange);
      AudioObjectAddPropertyListenerBlock(device, &MUTE, dispatch_get_main_queue(), onChange);
    }
  }
  read_state();
}

static void command(const char *line) {
  const char *p;
  if (device == kAudioObjectUnknown) return;
  if ((p = strstr(line, "\"set\":"))) {
    char *end;
    double v = strtod(p + 6, &end);
    if (end != p + 6 && isfinite(v)) {
      Float32 volume = (Float32)fmin(1, fmax(0, v));
      AudioObjectSetPropertyData(device, &VOLUME, 0, NULL, sizeof volume, &volume);
    }
  }
  if ((p = strstr(line, "\"mute\":"))) {
    UInt32 muted = strncmp(p + 7, "true", 4) == 0;
    if (muted || strncmp(p + 7, "false", 5) == 0) AudioObjectSetPropertyData(device, &MUTE, 0, NULL, sizeof muted, &muted);
  }
}

int main(void) {
  onChange = ^(UInt32 n, const AudioObjectPropertyAddress *a) {
    (void)n;
    (void)a;
    read_state();
  };
  AudioObjectAddPropertyListenerBlock(kAudioObjectSystemObject, &DEFAULT_OUTPUT, dispatch_get_main_queue(), ^(UInt32 n, const AudioObjectPropertyAddress *a) {
    (void)n;
    (void)a;
    follow_default_output();
  });
  dispatch_async(dispatch_get_main_queue(), ^{ follow_default_output(); });

  dispatch_source_t beat = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
  dispatch_source_set_timer(beat, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC), 5 * NSEC_PER_SEC, NSEC_PER_SEC / 10);
  dispatch_source_set_event_handler(beat, ^{ print_last(); });
  dispatch_resume(beat);

  dispatch_async(dispatch_get_global_queue(QOS_CLASS_DEFAULT, 0), ^{
    char line[256];
    while (fgets(line, sizeof line, stdin)) {
      char *copy = strdup(line);
      dispatch_async(dispatch_get_main_queue(), ^{
        command(copy);
        free(copy);
      });
    }
    dispatch_async(dispatch_get_main_queue(), ^{ exit(0); });
  });
  dispatch_main();
}
