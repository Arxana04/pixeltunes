#import "Session.h"
@interface NoRedirect : NSObject <NSURLSessionTaskDelegate>
@end
@implementation NoRedirect
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task
 willPerformHTTPRedirection:(NSHTTPURLResponse *)response newRequest:(NSURLRequest *)request
 completionHandler:(void (^)(NSURLRequest *))completion {
    completion(nil);
}
@end

NSDictionary *refreshSpotify(NSDictionary *session) {
    NSCharacterSet *safe = [NSCharacterSet characterSetWithCharactersInString:
        @"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"];
    NSString *form = [NSString stringWithFormat:@"grant_type=refresh_token&client_id=%@&refresh_token=%@",
        [session[@"clientId"] stringByAddingPercentEncodingWithAllowedCharacters:safe],
        [session[@"refreshToken"] stringByAddingPercentEncodingWithAllowedCharacters:safe]];
    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:
        [NSURL URLWithString:@"https://accounts.spotify.com/api/token"]];
    request.HTTPMethod = @"POST";
    request.HTTPBody = [form dataUsingEncoding:NSUTF8StringEncoding];
    [request setValue:@"application/x-www-form-urlencoded" forHTTPHeaderField:@"Content-Type"];
    NSURLSessionConfiguration *config = NSURLSessionConfiguration.ephemeralSessionConfiguration;
    config.timeoutIntervalForResource = 10;
    config.URLCache = nil;
    NSURLSession *http = [NSURLSession sessionWithConfiguration:config delegate:[NoRedirect new] delegateQueue:nil];
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    __block NSDictionary *result;
    [[http dataTaskWithRequest:request completionHandler:^(NSData *data, NSURLResponse *response, NSError *err) {
        NSHTTPURLResponse *r = (NSHTTPURLResponse *)response;
        if (!err && r.statusCode == 429) {
            result = @{@"error":@"rate_limited", @"delay":@(MAX(1,[[r valueForHTTPHeaderField:@"Retry-After"] integerValue])*1000)};
        } else if (!err && (r.statusCode == 200 || r.statusCode == 400) && data) {
            id body = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
            if ([body isKindOfClass:NSDictionary.class]) result = body;
        }
        dispatch_semaphore_signal(done);
    }] resume];
    dispatch_semaphore_wait(done, DISPATCH_TIME_FOREVER);
    [http finishTasksAndInvalidate];
    return result ?: @{@"error":@"network_error"};
}
