import type { Context } from './context.ts';
import { AuthService } from './auth/service.ts';
import { ClaimService } from './claims/service.ts';
import { ImportService } from './invoices/import.ts';
import { InvoiceService } from './invoices/service.ts';
import { MarkService } from './marks/service.ts';
import { PriceListService } from './suppliers/price-lists.ts';
import { SupplierService } from './suppliers/service.ts';
import { TeamService } from './workspaces/team.ts';
import { WorkspaceService } from './workspaces/service.ts';

export function createServices(ctx: Context) {
  const workspaces = new WorkspaceService(ctx);
  const marks = new MarkService(ctx);
  const suppliers = new SupplierService(ctx);
  return {
    auth: new AuthService(ctx),
    workspaces,
    team: new TeamService(ctx),
    imports: new ImportService(ctx, workspaces),
    invoices: new InvoiceService(ctx, marks),
    marks,
    claims: new ClaimService(ctx, marks),
    suppliers,
    prices: new PriceListService(ctx, suppliers),
  };
}

export type Services = ReturnType<typeof createServices>;
