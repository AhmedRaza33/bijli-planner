import { redirect } from "next/navigation";

// The setup starts at the connection step; the start page offers the other ways in.
export default function SetupPage() {
  redirect("/setup/connection");
}
