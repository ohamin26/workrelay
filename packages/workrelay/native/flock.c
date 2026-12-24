#include <errno.h>
#include <stdint.h>
#include <string.h>
#include <sys/file.h>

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

NAPI_MODULE_INIT() {
  napi_value lock;
  if (napi_create_function(env, "tryExclusiveLock", NAPI_AUTO_LENGTH, try_exclusive_lock, NULL, &lock) != napi_ok ||
      napi_set_named_property(env, exports, "tryExclusiveLock", lock) != napi_ok) {
    napi_throw_error(env, "ERR_WORKRELAY_FLOCK", "Cannot initialize file locking.");
    return NULL;
  }
  return exports;
}
