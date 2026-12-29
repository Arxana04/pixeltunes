#import "Session.h"
#include <node_api.h>

// Run blocking XPC on a worker, never on Electron's main thread.
typedef struct {
    napi_async_work work;
    napi_deferred promise;
    char *input;
    char *output;
} Job;
static void perform(napi_env env, void *context) {
    Job *job = context;
    @autoreleasepool {
        NSXPCConnection *link = [[NSXPCConnection alloc] initWithServiceName:SERVICE];
        [link setCodeSigningRequirement:requirement(SERVICE)];
        link.remoteObjectInterface = [NSXPCInterface interfaceWithProtocol:@protocol(Session)];
        [link resume];
        dispatch_semaphore_t done = dispatch_semaphore_create(0);
        __block NSData *response;
        id<Session> proxy = [link remoteObjectProxyWithErrorHandler:^(NSError *error) {
            dispatch_semaphore_signal(done);
        }];
        [proxy request:[NSData dataWithBytes:job->input length:strlen(job->input)] reply:^(NSData *result) {
            response = result;
            dispatch_semaphore_signal(done);
        }];
        if (!dispatch_semaphore_wait(done,dispatch_time(DISPATCH_TIME_NOW, 20*NSEC_PER_SEC)) && response) {
            job->output = strndup(response.bytes,response.length);
        }
        [link invalidate];
    }
}
static void complete(napi_env env, napi_status status, void *context) {
    Job *job = context;
    napi_value value;
    napi_create_string_utf8(env,job->output ?: "{\"error\":\"secure_storage_locked\"}",NAPI_AUTO_LENGTH,&value);
    napi_resolve_deferred(env,job->promise,value);
    napi_delete_async_work(env,job->work);
    free(job->input);
    free(job->output);
    free(job);
}
static napi_value invoke(napi_env env, napi_callback_info info) {
    napi_value arg, promise, name;
    size_t count=1, len=0;
    napi_get_cb_info(env,info,&count,&arg,NULL,NULL);
    if (!count || napi_get_value_string_utf8(env,arg,NULL,0,&len)!=napi_ok || len>65536) {
        napi_throw_error(env,NULL,"Invalid session request");
        return NULL;
    }
    Job *job = calloc(1,sizeof(Job));
    job->input = calloc(len+1,1);
    napi_get_value_string_utf8(env,arg,job->input,len+1,&len);
    napi_create_promise(env,&job->promise,&promise);
    napi_create_string_utf8(env,"SpotifySession",NAPI_AUTO_LENGTH,&name);
    if (napi_create_async_work(env,NULL,name,perform,complete,job,&job->work)!=napi_ok ||
        napi_queue_async_work(env,job->work)!=napi_ok) {
        if (job->work) napi_delete_async_work(env,job->work);
        free(job->input);
        free(job);
        napi_throw_error(env,NULL,"Session worker unavailable");
        return NULL;
    }
    return promise;
}
NAPI_MODULE_INIT() {
    napi_value fn;
    napi_create_function(env,"request",NAPI_AUTO_LENGTH,invoke,NULL,&fn);
    return fn;
}
