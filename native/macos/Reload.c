// Execute WidgetCenter in the containing application, with its actual bundle ID.
#include <node_api.h>
extern void reloadPixelTunes(void);
static napi_value reload(napi_env env, napi_callback_info info) {
    reloadPixelTunes();
    return NULL;
}
NAPI_MODULE_INIT() {
    napi_value fn;
    if (napi_create_function(env, "reload", NAPI_AUTO_LENGTH, reload, NULL, &fn) != napi_ok)
        return NULL;
    return fn;
}
