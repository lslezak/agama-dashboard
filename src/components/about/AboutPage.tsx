/** The About page (SPECIFICATION.md §8.5): what the dashboard is, and how to use it. */
import {
  Card,
  CardBody,
  CardTitle,
  Content,
  PageSection,
  Stack,
  Title,
} from "@patternfly/react-core";
import ExternalLinkAltIcon from "@patternfly/react-icons/dist/esm/icons/external-link-alt-icon";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { BUILD_INFO, type BuildInfo } from "../../buildInfo";
import { useSettings } from "../../services";
import { t } from "../../utils/i18n";
import { CorsBootParameter } from "../common/CorsNote";
import { DiscoveryCommand } from "../instances/Discovery";

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <Card id={id} isPlain>
      <CardTitle>
        <Title headingLevel="h2" size="lg">
          {title}
        </Title>
      </CardTitle>
      <CardBody>
        <Content>{children}</Content>
      </CardBody>
    </Card>
  );
}

/** "Built on <date> from commit <commit>", the commit linking to its sources */
export function BuildFooter({ build = BUILD_INFO }: { build?: BuildInfo }) {
  // The same for everyone, wherever they are: English, 24-hour UTC, with the time zone.
  const date = new Intl.DateTimeFormat("en", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "UTC",
    timeZoneName: "short",
  }).format(new Date(build.date));
  // The commit is a link: the sentence is split at its placeholder.
  const [before = "", after = ""] = t("Built on %s from commit %s.", date).split("%s");
  const commit = build.sourceUrl ? (
    <a href={build.sourceUrl} target="_blank" rel="noopener noreferrer">
      <code>{build.commit}</code> <ExternalLinkAltIcon aria-hidden />
    </a>
  ) : (
    <code>{build.commit}</code>
  );
  return (
    <Content component="small">
      {build.commit ? (
        <>
          {before}
          {commit}
          {after}
        </>
      ) : (
        t("Built on %s.", date)
      )}
      {build.modified && ` ${t("The build includes uncommitted changes.")}`}
    </Content>
  );
}

export function AboutPage() {
  const discoveryAddress = useSettings((state) => state.settings.discoveryAddress);
  return (
    <>
      <PageSection>
        <Title headingLevel="h1">{t("About Agama Dashboard")}</Title>
      </PageSection>
      <PageSection>
        <Stack hasGutter>
          <Section id="about-what" title={t("What it is")}>
            <p>
              {t(
                "Agama Dashboard monitors and controls several Agama installers at once: their status, hardware and installation progress, and the profiles loaded into them.",
              )}
            </p>
            <p>
              {t(
                "It is a static web page without a server of its own. Your browser talks directly to each Agama instance. Instances, profiles and settings are stored in this browser only; passwords are kept in memory and are never stored.",
              )}
            </p>
          </Section>

          <Section id="about-usage" title={t("How to use it")}>
            <ol>
              <li>
                <p>
                  <strong>{t("Boot the installers for the dashboard.")}</strong>{" "}
                  {t(
                    "Agama answers only web pages it allows. Add this boot parameter to the kernel command line of each Agama instance:",
                  )}
                </p>
                <CorsBootParameter />
              </li>
              <li>
                <p>
                  <strong>{t("Add the instances.")}</strong>{" "}
                  {t(
                    "On the Instances page, Add asks for the address of an instance (for example agama.local) and helps with its certificate. To find the instances in your network automatically, run the discovery server on this computer and keep mDNS discovery on, at the top:",
                  )}
                </p>
                <DiscoveryCommand address={discoveryAddress} />
              </li>
              <li>
                <p>
                  <strong>{t("Log in.")}</strong>{" "}
                  {t(
                    "Enter the root password of the installer once: it is kept as a known password for this session and logs in the other instances that use it automatically. Known passwords can also be entered in the",
                  )}{" "}
                  <Link to="/settings#known-passwords">{t("Settings")}</Link>.
                </p>
              </li>
              <li>
                <p>
                  <strong>{t("Prepare a profile.")}</strong>{" "}
                  {t(
                    "On the Profiles page, create, upload or edit auto-installation profiles (JSON or Jsonnet), or save the configuration of an instance as one.",
                  )}{" "}
                  <Link to="/profiles">{t("Go to Profiles")}</Link>
                </p>
              </li>
              <li>
                <p>
                  <strong>{t("Load and install.")}</strong>{" "}
                  {t(
                    "Drag a profile, or a JSON or Jsonnet file from your desktop, onto an instance, or use Load profile… in its menu. When an instance is Ready to install, start the installation, follow its progress in the table, and reboot it when it has finished.",
                  )}
                </p>
              </li>
            </ol>
            <p>
              {t(
                "The row menu of an instance also opens the Agama web UI, a terminal, the details of the instance, and its logs.",
              )}
            </p>
          </Section>
        </Stack>
      </PageSection>
      <PageSection component="footer">
        <BuildFooter />
      </PageSection>
    </>
  );
}
