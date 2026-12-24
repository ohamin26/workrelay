#include <errno.h>
#include <stdint.h>
#include <string.h>
#include <sys/file.h>
#include <sys/wait.h>
#include <unistd.h>

#include <node_api.h>

static napi_value try_exclusive_lock(napi_env env, napi_callback_info info) {
  size_t count = 1;
  napi_value argument;
  int32_t fd;
  if (napi_get_cb_info(env, info, &count, &argument, NULL, NULL) != napi_ok ||
      count != 1 || napi_get_value_int32(env, argument, &fd) != napi_ok || fd < 0) {
    napi_throw_type_error(env, NULL, "Expected an open file descriptor.");
    return NULL;
  }

  int result;
  do {
    result = flock(fd, LOCK_EX | LOCK_NB);
  } while (result == -1 && errno == EINTR);
  if (result == -1 && errno != EWOULDBLOCK && errno != EAGAIN) {
    napi_throw_error(env, "ERR_WORKRELAY_FLOCK", strerror(errno));
    return NULL;
  }

  napi_value acquired;
  if (napi_get_boolean(env, result == 0, &acquired) != napi_ok) {
    napi_throw_error(env, "ERR_WORKRELAY_FLOCK", "Cannot return file lock status.");
    return NULL;
  }
  return acquired;
}

// A live validator must stay in the group owned by its supervisor. Exercise
// both calls from a child that could normally detach from the inherited group.
static napi_value process_group_calls_denied(napi_env env, napi_callback_info info) {
  (void)info;
  const pid_t child = fork();
  if (child == 0) {
    const int sid = setsid();
    const int denied_sid = sid == -1 && (errno == EPERM || errno == EACCES);
    const int pgid = setpgid(0, 0);
    const int denied_pgid = pgid == -1 && (errno == EPERM || errno == EACCES);
    _exit(denied_sid && denied_pgid ? 0 : 1);
  }
  int status = 0;
  pid_t result = -1;
  if (child > 0) {
    do {
      result = waitpid(child, &status, 0);
    } while (result == -1 && errno == EINTR);
  }
  napi_value denied;
  if (napi_get_boolean(env, result > 0 && WIFEXITED(status) && WEXITSTATUS(status) == 0, &denied) != napi_ok) {
    napi_throw_error(env, NULL, "Cannot return the process-group isolation result.");
    return NULL;
  }
  return denied;
}

NAPI_MODULE_INIT() {
  napi_value lock;
  if (napi_create_function(env, "tryExclusiveLock", NAPI_AUTO_LENGTH, try_exclusive_lock, NULL, &lock) != napi_ok ||
      napi_set_named_property(env, exports, "tryExclusiveLock", lock) != napi_ok) {
    napi_throw_error(env, "ERR_WORKRELAY_FLOCK", "Cannot initialize file locking.");
    return NULL;
  }
  napi_value probe;
  if (napi_create_function(env, "processGroupCallsDenied", NAPI_AUTO_LENGTH, process_group_calls_denied, NULL, &probe) != napi_ok ||
      napi_set_named_property(env, exports, "processGroupCallsDenied", probe) != napi_ok) {
    napi_throw_error(env, NULL, "Cannot initialize the process-group isolation probe.");
    return NULL;
  }
  return exports;
}
