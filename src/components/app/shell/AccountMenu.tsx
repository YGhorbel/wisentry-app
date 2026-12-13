"use client";

import { ChevronsUpDownIcon, LogOutIcon, SettingsIcon, UserIcon } from "lucide-react";
import Link from "next/link";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/shadcn/dropdown-menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/shadcn/sidebar";

const SIGN_OUT_FORM = "app-signout";

/**
 * The account menu in the sidebar footer. `signOut` is true only when a real sign-in is configured (Cognito or magic link);
 * the fixed dev session has nothing to sign out of. Sign out is a plain form POST to the logout route, which checks the origin.
 * The form sits outside the menu portal, so it exists while the menu is closed.
 * No email or name is shown: the client holds no session data.
 */
export function AccountMenu({ signOut }: { signOut: boolean }) {
  const { isMobile } = useSidebar();
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        {signOut ? <form id={SIGN_OUT_FORM} method="post" action="/api/auth/logout" hidden /> : null}
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton tooltip="Account" className="h-11 md:h-8" />}>
            <UserIcon aria-hidden />
            <span className="min-w-0 flex-1 truncate">Account</span>
            <ChevronsUpDownIcon aria-hidden className="ml-auto" />
          </DropdownMenuTrigger>
          <DropdownMenuContent side={isMobile ? "top" : "right"} align="end" className="min-w-48">
            <DropdownMenuItem render={<Link href="/studio/settings" />}>
              <SettingsIcon aria-hidden />
              Settings
            </DropdownMenuItem>
            {signOut ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem render={<button type="submit" form={SIGN_OUT_FORM} />}>
                  <LogOutIcon aria-hidden />
                  Sign out
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
