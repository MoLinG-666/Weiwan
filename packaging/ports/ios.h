// Minimal declarations for the Linux cross build. Xcode uses the platform headers.
typedef unsigned long NSUInteger;
typedef long NSInteger;
typedef _Bool BOOL;
typedef struct CGPoint {double x,y;} CGPoint;
typedef struct CGSize {double width,height;} CGSize;
typedef struct CGRect {CGPoint origin; CGSize size;} CGRect;
#define nil ((id)0)
#define YES 1
#define NO 0
typedef NSInteger WKNavigationActionPolicy;
@protocol UIApplicationDelegate @end
@protocol WKNavigationDelegate @end
@protocol WKDownloadDelegate @end
@class NSString, NSURL, NSDictionary, UIApplication, NSURLResponse, NSError;
@interface NSObject
- (BOOL)isEqual:(id)object;
+ (id)alloc;
+ (id)new;
+ (Class)class;
- (id)init;
- (void)performSelectorInBackground:(SEL)sel withObject:(id)obj;
- (void)performSelector:(SEL)sel withObject:(id)obj afterDelay:(double)delay;
@end
@interface NSString : NSObject
+ (instancetype)stringWithContentsOfFile:(NSString*)file encoding:(NSUInteger)encoding error:(void*)error;
- (NSString*)stringByAppendingPathComponent:(NSString*)c;
- (BOOL)isEqualToString:(NSString*)value;
- (BOOL)hasPrefix:(NSString*)value;
@property(readonly) const char *fileSystemRepresentation;
@property(readonly) NSString *lastPathComponent;
@end
@interface NSArray : NSObject
+ (instancetype)arrayWithObjects:(const id [])items count:(NSUInteger)n;
@end
@interface NSBundle : NSObject
+ (NSBundle*)mainBundle;
@property(readonly) NSString *resourcePath;
@end
@interface NSFileManager : NSObject
+ (NSFileManager*)defaultManager;
- (BOOL)removeItemAtPath:(NSString*)path error:(void*)e;
- (BOOL)createDirectoryAtPath:(NSString*)path withIntermediateDirectories:(BOOL)intermediates attributes:(NSDictionary*)a error:(void*)e;
@end
@interface NSURL : NSObject
+ (NSURL*)URLWithString:(NSString*)s;
+ (NSURL*)fileURLWithPath:(NSString*)s;
@property(readonly) NSString *host,*scheme;
@property(readonly) id port;
@end
@interface NSURLRequest : NSObject
+ (NSURLRequest*)requestWithURL:(NSURL*)url;
@property(readonly) NSURL *URL;
@end
@interface UIColor : NSObject
+ (UIColor*)colorWithRed:(double)r green:(double)g blue:(double)b alpha:(double)a;
@end
@interface UIResponder : NSObject @end
@interface UIView : UIResponder
@property CGRect frame;
@property(readonly) CGRect bounds;
@property NSUInteger autoresizingMask;
@property(strong) UIColor *backgroundColor;
- (id)initWithFrame:(CGRect)rect;
- (void)addSubview:(UIView*)v;
- (void)removeFromSuperview;
@end
@interface UILabel : UIView
@property(copy) NSString *text;
@property NSInteger textAlignment;
@end
@interface UIScreen : NSObject
+ (UIScreen*)mainScreen;
@property(readonly) CGRect bounds;
@end
@interface UIPopoverPresentationController : NSObject
@property(strong) UIView *sourceView;
@property CGRect sourceRect;
@end
@interface UIViewController : UIResponder
@property(strong) UIView *view;
@property(readonly) UIPopoverPresentationController *popoverPresentationController;
- (void)presentViewController:(UIViewController*)vc animated:(BOOL)a completion:(void(^)(void))block;
@end
@interface UIActivityViewController : UIViewController
- (id)initWithActivityItems:(NSArray*)items applicationActivities:(NSArray*)actions;
@end
@interface UIWindow : UIView
@property(strong) UIViewController *rootViewController;
- (void)makeKeyAndVisible;
@end
@interface WKWebViewConfiguration : NSObject
@property NSUInteger mediaTypesRequiringUserActionForPlayback;
@end
@interface WKWebView : UIView
@property(weak) id navigationDelegate;
- (id)initWithFrame:(CGRect)frame configuration:(WKWebViewConfiguration*)conf;
- (id)loadRequest:(NSURLRequest*)req;
@end
@interface WKNavigationAction : NSObject
@property(readonly) NSURLRequest *request;
@property(readonly) BOOL shouldPerformDownload;
@end
@interface WKDownload : NSObject
@property(weak) id delegate;
@end
@interface NSUUID : NSObject
+ (NSUUID*)UUID;
@property(readonly) NSString *UUIDString;
@end
extern NSString *NSHomeDirectory(void),*NSTemporaryDirectory(void),*NSStringFromClass(Class cls);
extern int UIApplicationMain(int,char**,NSString*,NSString*);
extern unsigned long strlen(const char*);
extern void *malloc(unsigned long);
extern void *memcpy(void*,const void*,unsigned long);
extern void free(void*);
#define NSUTF8StringEncoding 4
