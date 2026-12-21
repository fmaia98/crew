// Native macOS UNUserNotificationCenter bridge for Switchyard.
// Gives desktop notifications real action buttons, inline text replies,
// thread grouping, and cross-device dismissal without stealing window focus.

#import <Foundation/Foundation.h>
#import <UserNotifications/UserNotifications.h>

typedef void (*YardNotifyActionCallback)(const char *json_utf8);
typedef void (*YardNotifyPermCallback)(void *ctx, int status);

// Permission status codes matching macos_notify.rs:
// 0 = unsupported, 1 = prompt, 2 = denied, 3 = granted.
static YardNotifyActionCallback g_action_cb = NULL;

static BOOL yard_has_bundle(void) {
    return [[NSBundle mainBundle] bundleIdentifier] != nil;
}

@interface YardNotificationDelegate : NSObject <UNUserNotificationCenterDelegate>
@end

@implementation YardNotificationDelegate

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))completionHandler {
    (void)center;
    (void)notification;
    if (@available(macOS 11.0, *)) {
        completionHandler(UNNotificationPresentationOptionBanner |
                          UNNotificationPresentationOptionSound |
                          UNNotificationPresentationOptionList);
    } else {
        completionHandler(UNNotificationPresentationOptionAlert |
                          UNNotificationPresentationOptionSound);
    }
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
didReceiveNotificationResponse:(UNNotificationResponse *)response
         withCompletionHandler:(void (^)(void))completionHandler {
    (void)center;
    NSString *actionId = response.actionIdentifier;
    if ([actionId isEqualToString:UNNotificationDismissActionIdentifier]) {
        completionHandler();
        return;
    }

    NSString *mapped = [actionId isEqualToString:UNNotificationDefaultActionIdentifier]
        ? @"open"
        : actionId;

    NSMutableDictionary *payload = [NSMutableDictionary dictionary];
    payload[@"action"] = mapped;

    NSDictionary *info = response.notification.request.content.userInfo;
    if ([info isKindOfClass:[NSDictionary class]]) {
        for (NSString *key in @[@"id", @"collapseId", @"sessionId", @"hostId", @"url", @"actionToken"]) {
            id val = info[key];
            if ([val isKindOfClass:[NSString class]]) {
                payload[key] = val;
            }
        }
    }

    if ([response isKindOfClass:[UNTextInputNotificationResponse class]]) {
        NSString *text = ((UNTextInputNotificationResponse *)response).userText;
        if (text != nil) {
            payload[@"text"] = text;
        }
    }

    if (g_action_cb != NULL) {
        NSData *data = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
        if (data != nil) {
            NSString *str = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
            if (str != nil) {
                g_action_cb([str UTF8String]);
            }
        }
    }
    completionHandler();
}

@end

static YardNotificationDelegate *g_delegate = NULL;

static NSSet<UNNotificationCategory *> *yard_base_categories(void) {
    UNNotificationAction *allow = [UNNotificationAction
        actionWithIdentifier:@"allow"
                       title:@"Allow once"
                     options:UNNotificationActionOptionNone];
    UNNotificationAction *allowAlways = [UNNotificationAction
        actionWithIdentifier:@"allow_always"
                       title:@"Allow for session"
                     options:UNNotificationActionOptionNone];
    UNNotificationAction *deny = [UNNotificationAction
        actionWithIdentifier:@"deny"
                       title:@"Deny"
                     options:UNNotificationActionOptionDestructive];
    UNNotificationCategory *approval = [UNNotificationCategory
        categoryWithIdentifier:@"YARD_APPROVAL"
                       actions:@[allow, allowAlways, deny]
             intentIdentifiers:@[]
                       options:UNNotificationCategoryOptionNone];

    UNTextInputNotificationAction *reply = [UNTextInputNotificationAction
        actionWithIdentifier:@"reply"
                       title:@"Reply"
                     options:UNNotificationActionOptionNone
        textInputButtonTitle:@"Send"
        textInputPlaceholder:@"Send a reply…"];
    UNNotificationAction *skip = [UNNotificationAction
        actionWithIdentifier:@"skip"
                       title:@"Skip"
                     options:UNNotificationActionOptionDestructive];
    UNNotificationCategory *question = [UNNotificationCategory
        categoryWithIdentifier:@"YARD_QUESTION"
                       actions:@[reply, skip]
             intentIdentifiers:@[]
                       options:UNNotificationCategoryOptionNone];

    UNNotificationCategory *replyCat = [UNNotificationCategory
        categoryWithIdentifier:@"YARD_REPLY"
                       actions:@[reply]
             intentIdentifiers:@[]
                       options:UNNotificationCategoryOptionNone];

    UNNotificationAction *retry = [UNNotificationAction
        actionWithIdentifier:@"retry"
                       title:@"Retry"
                     options:UNNotificationActionOptionNone];
    UNNotificationCategory *failed = [UNNotificationCategory
        categoryWithIdentifier:@"YARD_FAILED"
                       actions:@[retry, reply]
             intentIdentifiers:@[]
                       options:UNNotificationCategoryOptionNone];

    UNNotificationAction *approveSlack = [UNNotificationAction
        actionWithIdentifier:@"allow"
                       title:@"Approve"
                     options:UNNotificationActionOptionNone];
    UNNotificationCategory *slackAccess = [UNNotificationCategory
        categoryWithIdentifier:@"YARD_SLACK_ACCESS"
                       actions:@[approveSlack, deny]
             intentIdentifiers:@[]
                       options:UNNotificationCategoryOptionNone];

    UNNotificationAction *skipConn = [UNNotificationAction
        actionWithIdentifier:@"skip"
                       title:@"Skip"
                     options:UNNotificationActionOptionNone];
    UNNotificationCategory *connector = [UNNotificationCategory
        categoryWithIdentifier:@"YARD_CONNECTOR"
                       actions:@[skipConn]
             intentIdentifiers:@[]
                       options:UNNotificationCategoryOptionNone];

    UNNotificationCategory *info = [UNNotificationCategory
        categoryWithIdentifier:@"YARD_INFO"
                       actions:@[]
             intentIdentifiers:@[]
                       options:UNNotificationCategoryOptionNone];

    return [NSSet setWithArray:@[approval, question, replyCat, failed, slackAccess, connector, info]];
}

int yard_notify_available(void) {
    @autoreleasepool {
        return yard_has_bundle() ? 1 : 0;
    }
}

void yard_notify_init(YardNotifyActionCallback cb) {
    @autoreleasepool {
        g_action_cb = cb;
        if (!yard_has_bundle()) return;
        UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
        if (g_delegate == NULL) {
            g_delegate = [[YardNotificationDelegate alloc] init];
        }
        center.delegate = g_delegate;
        [center setNotificationCategories:yard_base_categories()];
    }
}

void yard_notify_permission_status(void *ctx, YardNotifyPermCallback cb) {
    @autoreleasepool {
        if (!yard_has_bundle()) {
            cb(ctx, 0);
            return;
        }
        [[UNUserNotificationCenter currentNotificationCenter]
            getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
                int code = 1;
                switch (settings.authorizationStatus) {
                    case UNAuthorizationStatusAuthorized:
                    case UNAuthorizationStatusProvisional:
                        code = 3;
                        break;
                    case UNAuthorizationStatusDenied:
                        code = 2;
                        break;
                    default:
                        code = 1;
                        break;
                }
                cb(ctx, code);
            }];
    }
}

void yard_notify_request_permission(void *ctx, YardNotifyPermCallback cb) {
    @autoreleasepool {
        if (!yard_has_bundle()) {
            cb(ctx, 0);
            return;
        }
        UNAuthorizationOptions opts = UNAuthorizationOptionAlert |
                                      UNAuthorizationOptionSound |
                                      UNAuthorizationOptionBadge;
        [[UNUserNotificationCenter currentNotificationCenter]
            requestAuthorizationWithOptions:opts
                          completionHandler:^(BOOL granted, NSError *error) {
                              (void)error;
                              cb(ctx, granted ? 3 : 2);
                          }];
    }
}

void yard_notify_show(const char *json_utf8) {
    @autoreleasepool {
        if (!yard_has_bundle() || json_utf8 == NULL) return;
        NSData *data = [NSData dataWithBytes:json_utf8 length:strlen(json_utf8)];
        NSDictionary *dict = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        if (![dict isKindOfClass:[NSDictionary class]]) return;

        UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
        NSString *title = [dict[@"title"] isKindOfClass:[NSString class]] ? dict[@"title"] : @"Switchyard";
        content.title = title;
        if ([dict[@"subtitle"] isKindOfClass:[NSString class]]) {
            content.subtitle = dict[@"subtitle"];
        }
        if ([dict[@"body"] isKindOfClass:[NSString class]]) {
            content.body = dict[@"body"];
        }
        content.sound = [UNNotificationSound defaultSound];

        NSString *category = [dict[@"category"] isKindOfClass:[NSString class]]
            ? dict[@"category"]
            : @"YARD_INFO";
        content.categoryIdentifier = category;

        if ([dict[@"sessionId"] isKindOfClass:[NSString class]]) {
            content.threadIdentifier = dict[@"sessionId"];
        }

        if (@available(macOS 12.0, *)) {
            NSString *kind = [dict[@"kind"] isKindOfClass:[NSString class]] ? dict[@"kind"] : @"";
            if ([kind isEqualToString:@"approval"] || [kind isEqualToString:@"question"] ||
                [kind isEqualToString:@"notify_owner"] || [kind isEqualToString:@"slack_access"] ||
                [kind isEqualToString:@"overload"]) {
                content.interruptionLevel = UNNotificationInterruptionLevelTimeSensitive;
            }
        }

        NSMutableDictionary *userInfo = [NSMutableDictionary dictionary];
        for (NSString *key in @[@"id", @"collapseId", @"sessionId", @"hostId", @"url", @"actionToken"]) {
            if ([dict[key] isKindOfClass:[NSString class]]) {
                userInfo[key] = dict[key];
            }
        }
        content.userInfo = userInfo;

        NSString *identifier = [dict[@"collapseId"] isKindOfClass:[NSString class]]
            ? dict[@"collapseId"]
            : ([dict[@"id"] isKindOfClass:[NSString class]] ? dict[@"id"] : [[NSUUID UUID] UUIDString]);

        UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
        // If this is a single-question prompt with short option buttons (`opt:0`), register
        // a per-notification category so macOS displays the actual option labels.
        NSArray *actions = [dict[@"actions"] isKindOfClass:[NSArray class]] ? dict[@"actions"] : nil;
        BOOL hasDynamicOpts = NO;
        if (actions != nil) {
            for (NSDictionary *a in actions) {
                if ([a isKindOfClass:[NSDictionary class]] &&
                    [a[@"id"] isKindOfClass:[NSString class]] &&
                    [a[@"id"] hasPrefix:@"opt:"]) {
                    hasDynamicOpts = YES;
                    break;
                }
            }
        }

        void (^deliver)(void) = ^{
            UNNotificationRequest *req = [UNNotificationRequest
                requestWithIdentifier:identifier
                              content:content
                              trigger:nil];
            [center addNotificationRequest:req withCompletionHandler:nil];
        };

        if (hasDynamicOpts) {
            NSString *dynCatId = [NSString stringWithFormat:@"YARD_Q_%@", identifier];
            NSMutableArray<UNNotificationAction *> *unActions = [NSMutableArray array];
            for (NSDictionary *a in actions) {
                if (![a isKindOfClass:[NSDictionary class]]) continue;
                NSString *aid = [a[@"id"] isKindOfClass:[NSString class]] ? a[@"id"] : nil;
                NSString *label = [a[@"label"] isKindOfClass:[NSString class]] ? a[@"label"] : nil;
                if (aid == nil || label == nil) continue;
                BOOL isInput = [a[@"input"] isKindOfClass:[NSNumber class]] && [a[@"input"] boolValue];
                BOOL isDestructive = [a[@"destructive"] isKindOfClass:[NSNumber class]] && [a[@"destructive"] boolValue];
                UNNotificationActionOptions opts = isDestructive
                    ? UNNotificationActionOptionDestructive
                    : UNNotificationActionOptionNone;
                if (isInput) {
                    NSString *ph = [a[@"placeholder"] isKindOfClass:[NSString class]] ? a[@"placeholder"] : @"Type your answer…";
                    [unActions addObject:[UNTextInputNotificationAction
                        actionWithIdentifier:aid
                                       title:label
                                     options:opts
                        textInputButtonTitle:@"Send"
                        textInputPlaceholder:ph]];
                } else {
                    [unActions addObject:[UNNotificationAction
                        actionWithIdentifier:aid
                                       title:label
                                     options:opts]];
                }
            }
            content.categoryIdentifier = dynCatId;
            UNNotificationCategory *dynCat = [UNNotificationCategory
                categoryWithIdentifier:dynCatId
                               actions:unActions
                     intentIdentifiers:@[]
                               options:UNNotificationCategoryOptionNone];
            [center getNotificationCategoriesWithCompletionHandler:^(NSSet<UNNotificationCategory *> *existing) {
                NSMutableSet<UNNotificationCategory *> *next = [NSMutableSet setWithSet:yard_base_categories()];
                for (UNNotificationCategory *c in existing) {
                    if ([c.identifier hasPrefix:@"YARD_Q_"] && ![c.identifier isEqualToString:dynCatId]) {
                        [next addObject:c];
                    }
                }
                [next addObject:dynCat];
                [center setNotificationCategories:next];
                deliver();
            }];
        } else {
            deliver();
        }
    }
}

void yard_notify_dismiss(const char *json_utf8) {
    @autoreleasepool {
        if (!yard_has_bundle() || json_utf8 == NULL) return;
        NSData *data = [NSData dataWithBytes:json_utf8 length:strlen(json_utf8)];
        NSArray *ids = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        if (![ids isKindOfClass:[NSArray class]] || ids.count == 0) return;
        NSMutableArray<NSString *> *strings = [NSMutableArray array];
        for (id item in ids) {
            if ([item isKindOfClass:[NSString class]] && ((NSString *)item).length > 0) {
                [strings addObject:item];
            }
        }
        if (strings.count == 0) return;
        UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
        [center removeDeliveredNotificationsWithIdentifiers:strings];
        [center removePendingNotificationRequestsWithIdentifiers:strings];
    }
}
