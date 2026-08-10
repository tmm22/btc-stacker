"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Zap } from "lucide-react";

export function QuickBuy() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Zap className="h-5 w-5 text-orange-500" />
          Quick Buy
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <Button disabled className="w-full">
          Quick Buy unavailable during security migration
        </Button>
        <p className="text-sm text-gray-400">
          Manual orders stay disabled until tenant adoption and order-safety
          review are complete.
        </p>
      </CardContent>
    </Card>
  );
}
