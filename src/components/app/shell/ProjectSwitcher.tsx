"use client";

import { CheckIcon, ChevronsUpDownIcon, FolderIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/shadcn/dropdown-menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/shadcn/sidebar";

/**
 * The current project, in the sidebar header. There is one project for now (more projects is a later brick), so the menu lists only it;
 * the switcher sits here so its place does not move when more arrive.
 */
export function ProjectSwitcher({ name }: { name: string }) {
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton aria-label={`Project: ${name}`} tooltip={`Project: ${name}`} className="h-11 md:h-8" />}>
            <FolderIcon aria-hidden />
            <span className="min-w-0 flex-1 truncate">{name}</span>
            <ChevronsUpDownIcon aria-hidden className="ml-auto" />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="min-w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Projects</DropdownMenuLabel>
              <DropdownMenuItem>
                <CheckIcon aria-hidden />
                <span className="truncate">{name}</span>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
