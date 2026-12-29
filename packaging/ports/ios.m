#if __has_include(<UIKit/UIKit.h>)
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#else
#import "ios.h"
#endif
extern int node_start(int, char **);

@interface BookApp : UIResponder <UIApplicationDelegate,WKNavigationDelegate,WKDownloadDelegate>
@property(strong) UIWindow *window;
@property(strong) UILabel *status;
@property(strong) NSString *home;
@property(strong) NSURL *launch;
@property(strong) WKWebView *web;
@property(strong) NSURL *exportURL;
@property NSInteger attempts;
@end

@implementation BookApp
- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)options {
    self.window=[[UIWindow alloc] initWithFrame:[UIScreen mainScreen].bounds];
    UIViewController *root=[UIViewController new];
    self.window.rootViewController=root;
    root.view.backgroundColor=[UIColor colorWithRed:0.98 green:0.96 blue:0.92 alpha:1];
    self.status=[[UILabel alloc] initWithFrame:root.view.bounds];
    self.status.autoresizingMask=18;
    self.status.textAlignment=1;
    self.status.text=@"未完书局  ·  正在开门";
    [root.view addSubview:self.status];
    [self.window makeKeyAndVisible];
    self.home=[NSHomeDirectory() stringByAppendingPathComponent:@"Library/Application Support/Weiwan"];
    NSFileManager *fm=[NSFileManager defaultManager];
    [fm createDirectoryAtPath:self.home withIntermediateDirectories:YES attributes:nil error:0];
    [fm removeItemAtPath:[self.home stringByAppendingPathComponent:@"window.txt"] error:0];
    [self performSelectorInBackground:@selector(runReader) withObject:nil];
    [self waitForBook];
    return YES;
}
- (void)runReader {
    @autoreleasepool {
        NSString *script=[NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:@"reader.cjs"];
        const char *args[]={"node",script.fileSystemRepresentation,self.home.fileSystemRepresentation,"--ios"};
        char *argv[5]={0};
        unsigned long size=0;
        for(int i=0;i<4;i++)size+=strlen(args[i])+1;
        char *block=malloc(size),*pos=block;
        if(!block)return;
        for(int i=0;i<4;i++){
            argv[i]=pos;
            unsigned long len=strlen(args[i])+1;
            memcpy(pos,args[i],len);
            pos+=len;
        }
        node_start(4,argv);
        free(block);
    }
}
- (void)waitForBook {
    NSString *value=[NSString stringWithContentsOfFile:[self.home stringByAppendingPathComponent:@"window.txt"] encoding:NSUTF8StringEncoding error:0];
    if([value hasPrefix:@"http://127.0.0.1:"]){
        self.launch=[NSURL URLWithString:value];
        UIView *view=self.window.rootViewController.view;
        WKWebViewConfiguration *conf=[WKWebViewConfiguration new];
        conf.mediaTypesRequiringUserActionForPlayback=0;
        self.web=[[WKWebView alloc] initWithFrame:view.bounds configuration:conf];
        self.web.autoresizingMask=18;
        self.web.navigationDelegate=self;
        [view addSubview:self.web];
        [self.status removeFromSuperview];
        [self.web loadRequest:[NSURLRequest requestWithURL:self.launch]];
    }else if([value hasPrefix:@"ERROR"] || ++self.attempts>450){
        self.status.text=@"书库启动失败，请关闭应用后重试";
    }else [self performSelector:@selector(waitForBook) withObject:nil afterDelay:0.1];
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)web {
    [web loadRequest:[NSURLRequest requestWithURL:self.launch]];
}
- (void)webView:(WKWebView *)web decidePolicyForNavigationAction:(WKNavigationAction *)action decisionHandler:(void(^)(WKNavigationActionPolicy))reply {
    NSURL *url=action.request.URL;
    BOOL local=[url.scheme isEqualToString:@"http"] && [url.host isEqualToString:@"127.0.0.1"] && [url.port isEqual:self.launch.port];
    BOOL download=action.shouldPerformDownload && (local || [url.scheme isEqualToString:@"blob"] || [url.scheme isEqualToString:@"data"]);
    reply(download ? (self.exportURL ? 0 : 2) : (local ? 1 : 0));
}
- (void)webView:(WKWebView *)web navigationAction:(WKNavigationAction *)action didBecomeDownload:(WKDownload *)download {
    download.delegate=self;
}
- (void)download:(WKDownload *)download decideDestinationUsingResponse:(NSURLResponse *)response suggestedFilename:(NSString *)filename completionHandler:(void(^)(NSURL *))reply {
    NSString *folder=[NSTemporaryDirectory() stringByAppendingPathComponent:NSUUID.UUID.UUIDString];
    [[NSFileManager defaultManager] createDirectoryAtPath:folder withIntermediateDirectories:YES attributes:nil error:0];
    self.exportURL=[NSURL fileURLWithPath:[folder stringByAppendingPathComponent:filename.lastPathComponent]];
    reply(self.exportURL);
}
- (void)downloadDidFinish:(WKDownload *)download {
    UIViewController *root=self.window.rootViewController;
    UIActivityViewController *share=[[UIActivityViewController alloc] initWithActivityItems:@[self.exportURL] applicationActivities:nil];
    share.popoverPresentationController.sourceView=root.view;
    share.popoverPresentationController.sourceRect=root.view.bounds;
    [root presentViewController:share animated:YES completion:nil];
    self.exportURL=nil;
}
- (void)download:(WKDownload *)download didFailWithError:(NSError *)error resumeData:(id)data {
    self.exportURL=nil;
}
@end
int main(int argc,char **argv){
    @autoreleasepool {return UIApplicationMain(argc,argv,nil,NSStringFromClass([BookApp class]));}
}
