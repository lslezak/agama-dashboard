import { Alert, AlertActionCloseButton, AlertGroup } from "@patternfly/react-core";
import { useNotifications } from "../../services";
import { t } from "../../utils/i18n";

/** Toasts for results of asynchronous actions (SPECIFICATION.md §8.4). Errors stay until closed. */
export function Notifications() {
  const notifications = useNotifications((state) => state.notifications);
  const dismiss = useNotifications((state) => state.dismiss);
  return (
    <AlertGroup isToast isLiveRegion>
      {notifications.map((notification) => (
        <Alert
          key={notification.id}
          variant={notification.variant}
          title={notification.title}
          timeout={notification.variant === "danger" ? false : 8000}
          onTimeout={() => dismiss(notification.id)}
          actionClose={
            <AlertActionCloseButton title={t("Close")} onClose={() => dismiss(notification.id)} />
          }
        >
          {notification.detail}
        </Alert>
      ))}
    </AlertGroup>
  );
}
