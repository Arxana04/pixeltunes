// Injected into a disposable test build only. Exercise the actual refresh form.
@interface Fixture : NSURLProtocol
@end
@implementation Fixture
+ (BOOL)canInitWithRequest:(NSURLRequest *)request { return YES; }
+ (NSURLRequest *)canonicalRequestForRequest:(NSURLRequest *)request { return request; }
- (void)stopLoading {}
- (void)startLoading {
    NSString *body = [[NSString alloc] initWithData:self.request.HTTPBody encoding:NSUTF8StringEncoding];
    if (!body && self.request.HTTPBodyStream) {
        NSInputStream *stream = self.request.HTTPBodyStream;
        [stream open];
        uint8_t buf[2048];
        NSInteger size = [stream read:buf maxLength:sizeof(buf)];
        [stream close];
        if (size > 0) body = [[NSString alloc] initWithBytes:buf length:size encoding:NSUTF8StringEncoding];
    }
    NSString *prefix = @"grant_type=refresh_token&client_id=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&refresh_token=fixture%2B";
    BOOL valid = [body hasPrefix:prefix] && [self.request.HTTPMethod isEqual:@"POST"] &&
        [self.request.URL.absoluteString isEqual:@"https://accounts.spotify.com/api/token"];
    NSInteger n = valid ? [[body substringFromIndex:prefix.length] integerValue] : -1;
    NSDictionary *grant = valid ? @{@"access_token":[NSString stringWithFormat:@"access-%ld",(long)n],
      @"refresh_token":[NSString stringWithFormat:@"fixture+%ld",(long)n+1], @"expires_in":@3600} : @{@"error":@"invalid_grant"};
    NSHTTPURLResponse *response = [[NSHTTPURLResponse alloc] initWithURL:self.request.URL statusCode:valid ? 200 : 400 HTTPVersion:@"HTTP/1.1" headerFields:nil];
    [self.client URLProtocol:self didReceiveResponse:response cacheStoragePolicy:NSURLCacheStorageNotAllowed];
    [self.client URLProtocol:self didLoadData:[NSJSONSerialization dataWithJSONObject:grant options:0 error:nil]];
    [self.client URLProtocolDidFinishLoading:self];
}
@end
