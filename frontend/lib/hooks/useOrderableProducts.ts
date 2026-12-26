"use client";

import { useEffect, useState } from "react";

import { subscribeOrderableProducts, type OrderableProduct } from "@/lib/services/orderService";

/** The products that can be put on an order (live). */
export function useOrderableProducts() {
  const [products, setProducts] = useState<OrderableProduct[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () =>
      subscribeOrderableProducts(
        (list) => {
          setProducts(list);
          setIsLoading(false);
        },
        (err) => {
          setError(err.message);
          setIsLoading(false);
        },
      ),
    [],
  );

  return { products, isLoading, error };
}
