import { CallButton } from "@/components/CallButton";
import { SiteMessage } from "@/components/SiteMessage";
import { currentDealer } from "@/dealers";

export default async function SiteNotFound() {
  return (
    <SiteMessage title="We can't find that page" text="It may have moved. You can see our cars, or call us.">
      <CallButton dealer={await currentDealer()} variant="quiet" />
    </SiteMessage>
  );
}
